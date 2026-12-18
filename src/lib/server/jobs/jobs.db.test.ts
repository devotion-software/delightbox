import { and, eq, inArray, isNull, like, ne } from 'drizzle-orm';
import { crc32 } from 'node:zlib';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { deletionBackoffMs } from '../data/housekeeping.ts';
import {
	album,
	photo,
	photographer,
	photoUpload,
	scheduledTask,
	storageDeletion,
	user
} from '../data/schema.ts';
import { newId } from '../ids.ts';
import { makeAccount, snapshot, testDataLayer, uploadInput } from '../data/test-fixtures.ts';
import { createScheduler, nextRun, type TaskDefinition } from './scheduler.ts';
import { expiresAtFor, ukToday } from '../../expiry.ts';
import { InvalidInputError } from '../data/errors.ts';
import { createTasks, watermarkCopyKeys, type ExpiryWarning } from './tasks.ts';

const env = testDataLayer();
afterAll(() => env.pool.end());

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const start = env.clock.now;
const at = (ms: number) => (env.clock.now = new Date(start.getTime() + ms));

beforeEach(async () => {
	env.clock.now = start;
	await env.db.delete(storageDeletion);
	await env.db.delete(scheduledTask);
});

const ZEROS = new Uint8Array(1024 * 1024);

/** Storage that records what it was asked to do, and fails on request. */
function fakeStorage() {
	const s = {
		removed: [] as string[],
		aborted: [] as string[],
		copied: [] as string[],
		failRemove: false,
		/** Backup copies of these keys fail; a number gives the copy a wrong size. */
		badCopies: new Map<string, 'error' | number>(),
		sizes: new Map<string, number>(),
		/** Originals read for checksums; these keys are missing, or this many bytes short. */
		checksummed: [] as string[],
		missing: new Set<string>(),
		/** Files written with put, and read back with read. */
		files: new Map<string, Uint8Array<ArrayBuffer>>(),
		read(key: string) {
			return Promise.resolve(s.files.get(key) ?? null);
		},
		put(key: string, body: Uint8Array) {
			s.files.set(key, new Uint8Array(body));
			return Promise.resolve();
		},
		short: new Map<string, number>(),
		/** Every original reads as zeros of its recorded size. */
		async readFrom(key: string) {
			if (s.missing.has(key)) return null;
			s.checksummed.push(key);
			const [row] = await env.db
				.select({ bytes: photo.originalBytes })
				.from(photo)
				.where(eq(photo.originalKey, key));
			let left = (row?.bytes ?? 0) - (s.short.get(key) ?? 0);
			return new ReadableStream<Uint8Array>({
				pull(controller) {
					if (left <= 0) return controller.close();
					const n = Math.min(left, ZEROS.length);
					controller.enqueue(ZEROS.subarray(0, n));
					left -= n;
				}
			});
		},
		remove(keys: string[]) {
			if (s.failRemove) return Promise.reject(new Error('storage is down'));
			s.removed.push(...keys);
			return Promise.resolve();
		},
		abortMultipart(key: string, uploadId: string) {
			s.aborted.push(`${key}#${uploadId}`);
			return Promise.resolve();
		},
		backUp(key: string) {
			const bad = s.badCopies.get(key);
			if (bad === 'error') return Promise.reject(new Error('copy failed'));
			s.copied.push(key);
			return Promise.resolve(bad ?? s.sizes.get(key) ?? 20_000_000);
		}
	};
	return s;
}

const queuedKeys = async (prefix: string) =>
	(
		await env.db
			.select({ key: storageDeletion.objectKey })
			.from(storageDeletion)
			.where(like(storageDeletion.objectKey, `${prefix}%`))
	).map((r) => r.key);

describe('scheduler', () => {
	const task = (name: string, run: TaskDefinition['run']): TaskDefinition => ({
		name,
		schedule: { everyMinutes: 60 },
		maxMinutes: 10,
		run
	});

	it('runs a task in only one of two containers at once', async () => {
		let runs = 0;
		let release!: () => void;
		const slow = new Promise<void>((r) => (release = r));
		const def = task('race', async () => {
			runs++;
			await slow;
			return 'ok';
		});
		const one = createScheduler({
			housekeeping: env.data.housekeeping,
			tasks: [def],
			now: () => env.clock.now
		});
		const two = createScheduler({
			housekeeping: env.data.housekeeping,
			tasks: [def],
			now: () => env.clock.now
		});

		const first = one.runDue();
		await new Promise((r) => setTimeout(r, 50));
		expect(await two.runDue()).toEqual([]);
		release();
		expect(await first).toEqual(['race']);
		expect(runs).toBe(1);

		// Not due again until the next hour.
		expect(await two.runDue()).toEqual([]);
		at(HOUR + 1000);
		expect(await two.runDue()).toEqual(['race']);
	});

	it('takes over a task whose container died, once the lock runs out', async () => {
		const def = task('crash', () => Promise.resolve('ok'));
		await env.data.housekeeping.tasks.ensure('crash', env.clock.now);
		expect(await env.data.housekeeping.tasks.take('crash', 15 * 60_000)).not.toBeNull();

		const s = createScheduler({
			housekeeping: env.data.housekeeping,
			tasks: [def],
			now: () => env.clock.now
		});
		expect(await s.runDue()).toEqual([]);
		at(16 * 60_000);
		expect(await s.runDue()).toEqual(['crash']);
	});

	it('records the result or the error, and runs again on schedule after a failure', async () => {
		const reported: [string, string][] = [];
		const s = createScheduler({
			housekeeping: env.data.housekeeping,
			now: () => env.clock.now,
			log: () => undefined,
			onError: (error, where) => reported.push([where, String(error)]),
			tasks: [
				task('good', () => Promise.resolve('did 3 things')),
				task('bad', () => Promise.reject(new Error('boom')))
			]
		});
		expect(await s.runDue()).toEqual(['good', 'bad']);
		const rows = await env.data.housekeeping.tasks.list();
		const good = rows.find((r) => r.name === 'good')!;
		const bad = rows.find((r) => r.name === 'bad')!;
		expect(good).toMatchObject({ lastResult: 'did 3 things', lastError: null, lockToken: null });
		expect(bad.lastError).toContain('boom');
		expect(bad.nextRunAt.getTime()).toBe(start.getTime() + HOUR);
		// Reported (to Sentry, in index.ts) once, for the failing task only.
		expect(reported).toEqual([['bad', 'Error: boom']]);
	});

	it('works out the next daily run in UTC', () => {
		const daily = { dailyAtUtcHour: 2 };
		expect(nextRun(daily, new Date('2026-12-15T01:59:00Z')).toISOString()).toBe(
			'2026-12-15T02:00:00.000Z'
		);
		expect(nextRun(daily, new Date('2026-12-15T02:00:00Z')).toISOString()).toBe(
			'2026-12-16T02:00:00.000Z'
		);
		expect(nextRun(daily, new Date('2026-12-31T23:00:00Z')).toISOString()).toBe(
			'2027-01-01T02:00:00.000Z'
		);
	});
});

describe('deleting files', () => {
	it('queues files with the deletion, and keeps retrying while storage is down', async () => {
		const p = await makeAccount(env, 'Queue');
		const storage = fakeStorage();
		const tasks = createTasks({ data: env.data, storage, log: () => undefined });

		await p.me.photos.delete(p.albumId, [p.loosePhotos[0]]);
		const prefix = `${p.id}/${p.albumId}/${p.loosePhotos[0]}/`; // test photos: original, preview, thumb
		expect(await queuedKeys(prefix)).toHaveLength(3);

		storage.failRemove = true;
		expect(await tasks.deleteQueuedFiles()).toBe('deleted 0 files, 3 to retry');
		const [row] = await env.db
			.select()
			.from(storageDeletion)
			.where(like(storageDeletion.objectKey, `${prefix}%`));
		expect(row.attempts).toBe(1);
		expect(row.lastError).toContain('storage is down');
		expect(row.nextAttemptAt.getTime()).toBe(start.getTime() + deletionBackoffMs(1));

		// Not due yet: nothing is tried.
		expect(await tasks.deleteQueuedFiles()).toBe('deleted 0 files');

		storage.failRemove = false;
		at(deletionBackoffMs(1));
		expect(await tasks.deleteQueuedFiles()).toBe('deleted 3 files');
		expect(storage.removed.filter((k) => k.startsWith(prefix))).toHaveLength(3);
		expect(await queuedKeys(prefix)).toEqual([]);
	});

	it('backs off from one minute, doubling, up to six hours', () => {
		expect([1, 2, 3, 10, 50].map(deletionBackoffMs)).toEqual([
			60_000,
			120_000,
			240_000,
			6 * HOUR,
			6 * HOUR
		]);
	});

	it('cancels the multipart upload of a cancelled upload', async () => {
		const p = await makeAccount(env, 'QueueMultipart');
		const storage = fakeStorage();
		const tasks = createTasks({ data: env.data, storage });
		await p.me.uploads.cancel(p.pendingPhotoId);
		await tasks.deleteQueuedFiles();
		expect(storage.aborted).toEqual([
			`${p.id}/${p.albumId}/${p.pendingPhotoId}/original.jpg#mp-${p.id}`
		]);
		expect(storage.removed).toHaveLength(3);
	});

	it('rolls the queue back with the deletion', async () => {
		const p = await makeAccount(env, 'QueueRollback');
		// The second ID is not in the album, so the whole deletion is refused.
		await p.me.photos.delete(p.albumId, [p.loosePhotos[0], 'x'.repeat(25)]).catch(() => undefined);
		expect(await queuedKeys(`${p.id}/`)).toEqual([]);
	});
});

describe('purging deleted albums', () => {
	it('purges 30 days after deletion, not before, and touches nothing else', async () => {
		const p = await makeAccount(env, 'PurgeJob');
		const other = await makeAccount(env, 'PurgeJobOther');
		const storage = fakeStorage();
		const tasks = createTasks({ data: env.data, storage });
		await p.me.albums.delete(p.albumId);
		const otherBefore = await snapshot(env.db, other.id);
		const live = await p.me.albums.get(p.secondAlbumId);

		at(29 * DAY);
		await tasks.purgeExpiredAlbums();
		expect(await env.db.select().from(album).where(eq(album.id, p.albumId))).toHaveLength(1);

		at(30 * DAY + 60_000);
		await tasks.purgeExpiredAlbums();
		expect(
			await env.db
				.select()
				.from(album)
				.where(inArray(album.id, [p.albumId, p.deletedAlbumId]))
		).toEqual([]);
		// Four photos and the unfinished upload, whose multipart upload is cancelled too.
		expect(storage.removed.filter((k) => k.startsWith(`${p.id}/${p.albumId}/`))).toHaveLength(15);
		expect(storage.aborted).toContain(
			`${p.id}/${p.albumId}/${p.pendingPhotoId}/original.jpg#mp-${p.id}`
		);
		expect(await queuedKeys(`${p.id}/`)).toEqual([]);

		expect(await p.me.albums.get(p.secondAlbumId)).toEqual(live);
		// The other account's own deleted album went too (it is 30 days old); nothing else did.
		const otherAfter = await snapshot(env.db, other.id);
		expect(otherAfter.albums.map((a) => a.id)).toEqual(
			otherBefore.albums.map((a) => a.id).filter((id) => id !== other.deletedAlbumId)
		);
		expect(otherAfter.photos).toEqual(otherBefore.photos);
	});
});

describe('album expiry', () => {
	const today = () => ukToday(env.clock.now);
	const inDays = (n: number) => ukToday(new Date(env.clock.now.getTime() + n * DAY));

	function warningTasks() {
		const sent: ExpiryWarning[] = [];
		const tasks = createTasks({
			data: env.data,
			storage: fakeStorage(),
			log: () => undefined,
			sendExpiryWarning: (w) => {
				sent.push(w);
				return Promise.resolve();
			}
		});
		return { tasks, sent, mine: (albumId: string) => sent.filter((w) => w.albumId === albumId) };
	}

	it('warns the photographer once, 14 days ahead, and again after a new date', async () => {
		const p = await makeAccount(env, 'Expiring');
		// Test accounts have no sign-in; the warning goes to the sign-in's address.
		const userId = newId();
		const now = new Date();
		await env.db.insert(user).values({
			id: userId,
			name: 'Expiring',
			email: `${userId}@expiring.test`,
			createdAt: now,
			updatedAt: now
		});
		await env.db.update(photographer).set({ userId }).where(eq(photographer.id, p.id));
		const { tasks, mine } = warningTasks();
		const lastDay = inDays(20);
		const updated = await p.me.albums.update(p.albumId, { expiresOn: lastDay });
		expect(updated.expiresAt).toEqual(expiresAtFor(lastDay));

		await tasks.warnOfExpiry();
		expect(mine(p.albumId)).toEqual([]);

		at(7 * DAY);
		await tasks.warnOfExpiry();
		await tasks.warnOfExpiry();
		expect(mine(p.albumId)).toHaveLength(1);
		const [w] = mine(p.albumId);
		expect(w).toMatchObject({
			title: 'Expiring wedding',
			photographerId: p.id,
			expiresAt: expiresAtFor(lastDay),
			businessName: 'Expiring'
		});
		expect(w.email).toBe(`${userId}@expiring.test`);

		// The same date again changes nothing; a new one is warned of again.
		await p.me.albums.update(p.albumId, { expiresOn: lastDay });
		await tasks.warnOfExpiry();
		expect(mine(p.albumId)).toHaveLength(1);
		await p.me.albums.update(p.albumId, { expiresOn: inDays(10) });
		await tasks.warnOfExpiry();
		expect(mine(p.albumId)).toHaveLength(2);

		// Never: no warning. Deleted albums are not warned of.
		await p.me.albums.update(p.secondAlbumId, { expiresOn: inDays(3) });
		await p.me.albums.delete(p.secondAlbumId);
		await p.me.albums.update(p.albumId, { expiresOn: null });
		expect((await p.me.albums.get(p.albumId)).expiresAt).toBeNull();
		await tasks.warnOfExpiry();
		expect(mine(p.secondAlbumId)).toEqual([]);
	});

	it('refuses a past date, hides the gallery at the end of its day, and reopens', async () => {
		const p = await makeAccount(env, 'Closing');
		await expect(p.me.albums.update(p.albumId, { expiresOn: inDays(-1) })).rejects.toThrow(
			InvalidInputError
		);
		await p.me.albums.update(p.albumId, { expiresOn: today() });
		expect(await env.data.findGalleryByKey(p.urlKey)).not.toBeNull();

		env.clock.now = expiresAtFor(today());
		expect(await env.data.findGalleryByKey(p.urlKey)).toBeNull();
		// The photographer still has it, and a later date opens it again.
		expect((await p.me.albums.get(p.albumId)).title).toBe('Closing wedding');
		await p.me.albums.update(p.albumId, { expiresOn: inDays(30) });
		expect(await env.data.findGalleryByKey(p.urlKey)).not.toBeNull();
	});

	it('deletes an album for good 30 days after it expires, not before', async () => {
		const p = await makeAccount(env, 'Expired');
		const { tasks } = warningTasks();
		const lastDay = today();
		await p.me.albums.update(p.albumId, { expiresOn: lastDay });
		const ends = expiresAtFor(lastDay).getTime();
		const exists = async () =>
			(await env.db.select().from(album).where(eq(album.id, p.albumId))).length;

		env.clock.now = new Date(ends + 29 * DAY);
		await tasks.purgeExpiredAlbums();
		expect(await exists()).toBe(1);

		env.clock.now = new Date(ends + 30 * DAY + HOUR);
		await tasks.purgeExpiredAlbums();
		expect(await exists()).toBe(0);
		// Its photos' files are queued and removed; the other album is untouched.
		expect(await p.me.albums.get(p.secondAlbumId)).toMatchObject({ id: p.secondAlbumId });
	});
});

describe('abandoned uploads', () => {
	it('cancels uploads unfinished after 24 hours, with their parts', async () => {
		const p = await makeAccount(env, 'Abandoned');
		const storage = fakeStorage();
		const tasks = createTasks({ data: env.data, storage });
		at(12 * HOUR);
		const { photo: recent } = await p.me.uploads.start(p.albumId, uploadInput('IMG_recent.jpg'));

		at(24 * HOUR + 60_000);
		await tasks.cancelAbandonedUploads();
		const left = await env.db
			.select({ id: photoUpload.photoId })
			.from(photoUpload)
			.where(eq(photoUpload.photographerId, p.id));
		expect(left.map((r) => r.id)).toEqual([recent.id]);
		expect(await env.db.select().from(photo).where(eq(photo.id, p.pendingPhotoId))).toEqual([]);
		// Other accounts' old test uploads are cancelled too; check this account's.
		const mine = (keys: string[]) => keys.filter((k) => k.startsWith(`${p.id}/`));
		expect(mine(storage.aborted)).toEqual([
			`${p.id}/${p.albumId}/${p.pendingPhotoId}/original.jpg#mp-${p.id}`
		]);
		expect(mine(storage.removed)).toHaveLength(3);
		expect(await p.me.photos.list(p.albumId)).toHaveLength(4);
	});

	it('leaves uploads in a deleted album to the album purge (it can still be restored)', async () => {
		const p = await makeAccount(env, 'AbandonedDeleted');
		const tasks = createTasks({ data: env.data, storage: fakeStorage() });
		await p.me.albums.delete(p.albumId);
		at(2 * DAY);
		await tasks.cancelAbandonedUploads();
		expect(await env.db.select().from(photo).where(eq(photo.id, p.pendingPhotoId))).toHaveLength(1);
	});
});

describe('backups', () => {
	it('copies ready originals once, records it, and retries failures the next run', async () => {
		const p = await makeAccount(env, 'Backup');
		const storage = fakeStorage();
		const tasks = createTasks({ data: env.data, storage, log: () => undefined });
		const key = async (id: string) =>
			(await env.db.select({ k: photo.originalKey }).from(photo).where(eq(photo.id, id)))[0].k;
		const [broken, wrongSize] = await Promise.all([key(p.photoIds[0]), key(p.photoIds[1])]);
		storage.badCopies.set(broken, 'error');
		storage.badCopies.set(wrongSize, 123);

		await tasks.backUpOriginals();
		const rows = await env.db
			.select({ id: photo.id, backedUpAt: photo.backedUpAt, status: photo.uploadStatus })
			.from(photo)
			.where(eq(photo.photographerId, p.id));
		const backed = rows.filter((r) => r.backedUpAt).map((r) => r.id);
		expect(backed.sort()).toEqual([p.photoIds[2], p.photoIds[3]].sort());
		// The unfinished upload is not copied.
		expect(storage.copied.some((k) => k.includes(p.pendingPhotoId))).toBe(false);
		// Each failure was tried once in this run.
		expect(storage.copied.filter((k) => k === wrongSize)).toHaveLength(1);

		storage.badCopies.clear();
		storage.copied = [];
		await tasks.backUpOriginals();
		expect(storage.copied.filter((k) => k.startsWith(`${p.id}/`)).sort()).toEqual(
			[broken, wrongSize].sort()
		);
	});
});

describe('checksums', () => {
	it("records each ready original's checksum once, and retries failures the next run", async () => {
		const p = await makeAccount(env, 'Checksums');
		// Photos other tests left behind are not this test's business.
		await env.db
			.update(photo)
			.set({ crc32: 0 })
			.where(and(ne(photo.photographerId, p.id), isNull(photo.crc32)));
		const storage = fakeStorage();
		const tasks = createTasks({ data: env.data, storage, log: () => undefined });
		const keyOf = async (id: string) =>
			(await env.db.select({ k: photo.originalKey }).from(photo).where(eq(photo.id, id)))[0].k;
		const [gone, short] = await Promise.all([keyOf(p.photoIds[0]), keyOf(p.photoIds[1])]);
		storage.missing.add(gone);
		storage.short.set(short, 10);

		expect(await tasks.checksumOriginals()).toBe('checksummed 2 originals, 2 failed');
		const crcs = async () =>
			new Map(
				(
					await env.db
						.select({ id: photo.id, crc: photo.crc32 })
						.from(photo)
						.where(eq(photo.photographerId, p.id))
				).map((r) => [r.id, r.crc])
			);
		const zeros = crc32(new Uint8Array(20_000_000));
		let now = await crcs();
		expect(now.get(p.photoIds[2])).toBe(zeros);
		expect(now.get(p.photoIds[3])).toBe(zeros);
		expect(now.get(p.photoIds[0])).toBeNull();
		expect(now.get(p.photoIds[1])).toBeNull();
		// The unfinished upload is not read.
		expect(now.get(p.pendingPhotoId)).toBeNull();
		expect(storage.checksummed.some((k) => k.includes(p.pendingPhotoId))).toBe(false);

		storage.missing.clear();
		storage.short.clear();
		storage.checksummed = [];
		expect(await tasks.checksumOriginals()).toBe('checksummed 2 originals');
		expect(storage.checksummed.sort()).toEqual([gone, short].sort());
		now = await crcs();
		expect(now.get(p.photoIds[0])).toBe(zeros);
		expect(now.get(p.photoIds[1])).toBe(zeros);
	});
});

describe('watermark copies', () => {
	it('makes copies with the current watermark, remakes them after an edit, and queues the old', async () => {
		const p = await makeAccount(env, 'Marks');
		const storage = fakeStorage();
		const rows = () =>
			env.db
				.select({
					id: photo.id,
					previewKey: photo.previewKey,
					version: photo.watermarkVersion,
					wp: photo.watermarkPreviewKey,
					wt: photo.watermarkThumbKey
				})
				.from(photo)
				.where(and(eq(photo.albumId, p.albumId), eq(photo.uploadStatus, 'ready')));
		for (const r of await rows())
			storage.files.set(r.previewKey, new TextEncoder().encode('clean'));
		const tasks = createTasks({
			data: env.data,
			storage,
			log: () => undefined,
			makeWatermarkCopies: async (photographerId, watermarkId, preview) => {
				const w = await env.data.forPhotographer(photographerId).watermarks.get(watermarkId);
				const mark = (what: string) =>
					new TextEncoder().encode(`${what}:${w.version}:${new TextDecoder().decode(preview)}`);
				return { version: w.version, preview: mark('preview'), thumb: mark('thumb') };
			}
		});

		// No watermark yet: nothing to do for this album.
		await tasks.makeWatermarkedCopies();
		expect((await rows()).every((r) => r.version === null)).toBe(true);

		await p.me.albums.update(p.albumId, { watermarkId: p.watermarkId });
		const first = await p.me.watermarks.get(p.watermarkId);
		await tasks.makeWatermarkedCopies();
		let now = await rows();
		expect(now.filter((r) => r.version === first.version)).toHaveLength(4);
		for (const r of now) {
			expect(r.wp).toBe(watermarkCopyKeys(r.previewKey, first.version).previewKey);
			expect(new TextDecoder().decode(storage.files.get(r.wp!))).toBe(
				`preview:${first.version}:clean`
			);
			expect(new TextDecoder().decode(storage.files.get(r.wt!))).toBe(
				`thumb:${first.version}:clean`
			);
		}
		const progress = await p.me.photos.watermarkProgress(p.albumId, first.version);
		expect(progress).toEqual({ done: 4, total: 4 });

		// An edit gives a new version: every copy is made again, and the old ones are queued.
		const edited = await p.me.watermarks.update(p.watermarkId, { opacity: 80 });
		expect(edited.version).not.toBe(first.version);
		expect(await p.me.photos.watermarkProgress(p.albumId, edited.version)).toEqual({
			done: 0,
			total: 4
		});
		const oldKeys = now.flatMap((r) => [r.wp!, r.wt!]);
		await tasks.makeWatermarkedCopies();
		now = await rows();
		expect(now.every((r) => r.version === edited.version)).toBe(true);
		expect((await queuedKeys(`${p.id}/`)).filter((k) => oldKeys.includes(k)).sort()).toEqual(
			oldKeys.sort()
		);

		// A copy saved by someone else meanwhile wins; the loser's files are queued instead.
		const [one] = now;
		const lost = await env.data.housekeeping.watermarkCopies.save(one.id, 'stale0000000', {
			version: 'zzzzzzzzzzzz',
			previewKey: `${p.id}/lost-preview.jpg`,
			thumbKey: `${p.id}/lost-thumb.jpg`
		});
		expect(lost).toBe(false);
		expect(await queuedKeys(`${p.id}/lost-`)).toHaveLength(2);

		// Deleting a photo queues its watermarked copies with its other files.
		const keys = await p.me.photos.delete(p.albumId, [one.id]);
		expect(keys).toEqual(expect.arrayContaining([one.wp, one.wt]));
	});

	it('leaves photos in deleted albums alone', async () => {
		const p = await makeAccount(env, 'Marks gone');
		await p.me.albums.update(p.albumId, { watermarkId: p.watermarkId });
		await p.me.albums.delete(p.albumId);
		const due = await env.data.housekeeping.watermarkCopies.due(1000);
		expect(due.some((d) => d.photographerId === p.id)).toBe(false);
	});
});

describe('expired records', () => {
	it('runs every clean-up', async () => {
		const tasks = createTasks({ data: env.data, storage: fakeStorage() });
		expect(await tasks.removeExpiredRecords()).toMatch(
			/^removed \d+ rate-limit windows, \d+ sign-up claims, \d+ client sessions, \d+ client codes, \d+ deletion codes, \d+ checkouts settled$/
		);
	});
});

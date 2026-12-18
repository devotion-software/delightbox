import { crc32 } from 'node:zlib';
import type { DataLayer } from '../data/layer.ts';
import { NotFoundError } from '../data/errors.ts';
import type { Storage } from '../storage/create.ts';

// The housekeeping tasks (step 8b). Each returns a one-line summary for scheduled_task.
// Work across photographers is found with data.housekeeping (IDs only); changes go through
// data.forPhotographer(id), the tenancy layer.

type Deps = {
	data: Pick<
		DataLayer,
		'housekeeping' | 'forPhotographer' | 'rateLimits' | 'signup' | 'clientAccess' | 'stripeEvents'
	>;
	storage: Pick<Storage, 'abortMultipart' | 'remove' | 'backUp' | 'readFrom' | 'read' | 'put'>;
	/**
	 * Draws a photographer's watermark onto a clean preview (watermarks.ts). Returns the
	 * watermark's current version with the copies, which are stored under that version.
	 */
	makeWatermarkCopies?: (
		photographerId: string,
		watermarkId: string,
		preview: Uint8Array
	) => Promise<{ version: string; preview: Uint8Array; thumb: Uint8Array }>;
	/** Queues the photographer's expiry warning (expiry-warnings.ts). */
	sendExpiryWarning?: (warning: ExpiryWarning) => Promise<void>;
	/**
	 * Settles online checkouts left unconfirmed with Stripe (orders.ts): records paid ones,
	 * removes expired ones. Returns how many it settled.
	 */
	settleCheckouts?: () => Promise<number>;
	log?: (message: string) => void;
};

export type ExpiryWarning = {
	albumId: string;
	photographerId: string;
	title: string;
	expiresAt: Date;
	email: string;
	businessName: string;
};

/** Says whether a task may start another batch (false once its time is up, or on shutdown). */
type TimeLeft = () => boolean;
const always: TimeLeft = () => true;

const DELETE_BATCH = 1000;
const DELETE_LOCK_MS = 5 * 60_000;
const BACKUP_BATCH = 100;
const BACKUP_COPIES_AT_ONCE = 4;
/** Files that failed to copy in one run before it gives up until tomorrow. */
const BACKUP_MAX_FAILURES = 50;
const WATERMARK_BATCH = 20;
/** sharp uses several threads per image already. */
const WATERMARKS_AT_ONCE = 2;
const WATERMARK_MAX_FAILURES = 20;
const CHECKSUM_BATCH = 20;
const CHECKSUMS_AT_ONCE = 4;
/** Files that failed in one run before it waits for the next. */
const CHECKSUM_MAX_FAILURES = 20;

async function inParallel<T>(items: T[], limit: number, task: (item: T) => Promise<void>) {
	let next = 0;
	await Promise.all(
		Array.from({ length: Math.min(limit, items.length) }, async () => {
			while (next < items.length) await task(items[next++]);
		})
	);
}

/** Where a photo's watermarked copies go: beside its other files, named by version. */
export function watermarkCopyKeys(previewKey: string, version: string) {
	const dir = previewKey.slice(0, previewKey.lastIndexOf('/') + 1);
	return {
		previewKey: `${dir}wm-${version}-preview.jpg`,
		thumbKey: `${dir}wm-${version}-thumb.jpg`
	};
}

export function createTasks({
	data,
	storage,
	makeWatermarkCopies,
	sendExpiryWarning,
	settleCheckouts,
	log = console.log
}: Deps) {
	const { housekeeping } = data;

	/** Deletes queued files, batch by batch, until the queue has nothing due. */
	async function deleteQueuedFiles(timeLeft: TimeLeft = always) {
		let deleted = 0;
		let failed = 0;
		for (;;) {
			const rows = await housekeeping.deletions.claim(DELETE_BATCH, DELETE_LOCK_MS);
			if (rows.length === 0) break;
			try {
				for (const row of rows) {
					if (row.multipartId) await storage.abortMultipart(row.objectKey, row.multipartId);
				}
				await storage.remove(rows.map((r) => r.objectKey));
				await housekeeping.deletions.done(rows.map((r) => r.id));
				deleted += rows.length;
			} catch (error) {
				await housekeeping.deletions.retryLater(rows, String(error));
				failed += rows.length;
				log(`[jobs] file deletion failed, will retry: ${String(error)}`);
				break;
			}
			if (rows.length < DELETE_BATCH || !timeLeft()) break;
		}
		return `deleted ${deleted} files${failed ? `, ${failed} to retry` : ''}`;
	}

	/** Albums deleted more than 30 days ago go for good. */
	async function purgeExpiredAlbums(timeLeft: TimeLeft = always) {
		let purged = 0;
		for (;;) {
			const due = await housekeeping.expiredAlbums(50);
			for (const { photographerId, albumId } of due) {
				await data.forPhotographer(photographerId).purge.album(albumId);
				purged++;
			}
			if (due.length < 50 || !timeLeft()) break;
		}
		if (purged) await deleteQueuedFiles(timeLeft);
		return `purged ${purged} albums`;
	}

	/** Uploads unfinished for a day are cancelled and their parts removed. */
	async function cancelAbandonedUploads(timeLeft: TimeLeft = always) {
		let cancelled = 0;
		for (;;) {
			const due = await housekeeping.abandonedUploads(100);
			for (const { photographerId, photoId } of due) {
				try {
					await data.forPhotographer(photographerId).uploads.cancel(photoId);
					cancelled++;
				} catch (error) {
					// Finished or cancelled since it was listed.
					if (!(error instanceof NotFoundError)) throw error;
				}
			}
			if (due.length < 100 || !timeLeft()) break;
		}
		// Print JPEGs (18 Dec 2026) likewise.
		for (;;) {
			const due = await housekeeping.abandonedPrintUploads(100);
			for (const { photographerId, photoId } of due) {
				try {
					await data.forPhotographer(photographerId).printJpegs.cancel(photoId);
					cancelled++;
				} catch (error) {
					if (!(error instanceof NotFoundError)) throw error;
				}
			}
			if (due.length < 100 || !timeLeft()) break;
		}
		if (cancelled) await deleteQueuedFiles(timeLeft);
		return `cancelled ${cancelled} uploads`;
	}

	/** Copies originals not yet backed up to the backup bucket (inside storage). */
	async function backUpOriginals(timeLeft: TimeLeft = always) {
		let copied = 0;
		const failed: string[] = [];
		while (failed.length < BACKUP_MAX_FAILURES && timeLeft()) {
			const due = await housekeeping.backups.due(BACKUP_BATCH, failed);
			if (due.length === 0) break;
			const done: string[] = [];
			await inParallel(due, BACKUP_COPIES_AT_ONCE, async (p) => {
				try {
					const bytes = await storage.backUp(p.originalKey);
					if (bytes !== p.originalBytes)
						throw new Error(`copy is ${bytes} bytes, expected ${p.originalBytes}`);
					done.push(p.id);
				} catch (error) {
					failed.push(p.id);
					log(`[jobs] backup of ${p.id} failed, will retry tomorrow: ${String(error)}`);
				}
			});
			await housekeeping.backups.markDone(done);
			copied += done.length;
		}
		// Print JPEGs (18 Dec 2026), the same way.
		const failedPrints: string[] = [];
		while (failedPrints.length < BACKUP_MAX_FAILURES && timeLeft()) {
			const due = await housekeeping.printBackups.due(BACKUP_BATCH, failedPrints);
			if (due.length === 0) break;
			const done: { id: string; key: string }[] = [];
			await inParallel(due, BACKUP_COPIES_AT_ONCE, async (p) => {
				try {
					const bytes = await storage.backUp(p.key);
					if (bytes !== p.bytes) throw new Error(`copy is ${bytes} bytes, expected ${p.bytes}`);
					done.push({ id: p.id, key: p.key });
				} catch (error) {
					failedPrints.push(p.id);
					log(`[jobs] backup of ${p.id}'s print JPEG failed, will retry: ${String(error)}`);
				}
			});
			await housekeeping.printBackups.markDone(done);
			copied += done.length;
		}
		const failures = failed.length + failedPrints.length;
		return `backed up ${copied} files${failures ? `, ${failures} failed` : ''}`;
	}

	/** The CRC-32 of one stored file, and how many bytes it has. null: file is not there. */
	async function checksumOf(key: string) {
		const body = await storage.readFrom(key);
		if (!body) return null;
		let crc = 0;
		let bytes = 0;
		for await (const chunk of body) {
			crc = crc32(chunk, crc);
			bytes += chunk.length;
		}
		return { crc, bytes };
	}

	/**
	 * Works out the checksum of each new original, reading it once from storage, so album zips
	 * can resume (step 18). Existing photos are filled in the same way.
	 */
	async function checksumOriginals(timeLeft: TimeLeft = always) {
		let done = 0;
		const failed: string[] = [];
		while (failed.length < CHECKSUM_MAX_FAILURES && timeLeft()) {
			const due = await housekeeping.checksums.due(CHECKSUM_BATCH, failed);
			if (due.length === 0) break;
			await inParallel(due, CHECKSUMS_AT_ONCE, async (p) => {
				try {
					const result = await checksumOf(p.originalKey);
					if (!result) throw new Error('original is missing');
					if (result.bytes !== p.originalBytes)
						throw new Error(`original is ${result.bytes} bytes, expected ${p.originalBytes}`);
					await housekeeping.checksums.save(p.id, result.crc);
					done++;
				} catch (error) {
					failed.push(p.id);
					log(`[jobs] checksum of ${p.id} failed, will retry: ${String(error)}`);
				}
			});
		}
		return `checksummed ${done} originals${failed.length ? `, ${failed.length} failed` : ''}`;
	}

	/**
	 * Makes watermarked copies for photos in watermarked albums that lack current ones (step
	 * 19): new photos, a newly chosen watermark, or an edited one. Clients see a placeholder
	 * until then, never the clean copy (photo-links.ts).
	 */
	async function makeWatermarkedCopies(timeLeft: TimeLeft = always) {
		if (!makeWatermarkCopies) return 'no watermark renderer';
		let made = 0;
		const failed: string[] = [];
		while (failed.length < WATERMARK_MAX_FAILURES && timeLeft()) {
			const due = await housekeeping.watermarkCopies.due(WATERMARK_BATCH, failed);
			if (due.length === 0) break;
			await inParallel(due, WATERMARKS_AT_ONCE, async (p) => {
				try {
					const preview = await storage.read(p.previewKey);
					if (!preview) throw new Error('preview is missing');
					const copies = await makeWatermarkCopies(p.photographerId, p.watermarkId, preview);
					const keys = watermarkCopyKeys(p.previewKey, copies.version);
					await storage.put(keys.previewKey, copies.preview, 'image/jpeg');
					await storage.put(keys.thumbKey, copies.thumb, 'image/jpeg');
					const saved = await housekeeping.watermarkCopies.save(p.photoId, p.madeWith, {
						version: copies.version,
						...keys
					});
					if (saved) made++;
				} catch (error) {
					failed.push(p.photoId);
					log(`[jobs] watermark copy of ${p.photoId} failed, will retry: ${String(error)}`);
				}
			});
		}
		return `watermarked ${made} photos${failed.length ? `, ${failed.length} failed` : ''}`;
	}

	/**
	 * Warns photographers of albums expiring within 14 days (step 20), once per date. The
	 * album is marked first, so two containers never send the same warning.
	 */
	async function warnOfExpiry(timeLeft: TimeLeft = always) {
		if (!sendExpiryWarning) return 'no email';
		let sent = 0;
		while (timeLeft()) {
			const due = await housekeeping.expiryWarnings.due(50);
			for (const w of due) {
				if (!(await housekeeping.expiryWarnings.mark(w.albumId, w.expiresAt!))) continue;
				await sendExpiryWarning({ ...w, expiresAt: w.expiresAt! });
				sent++;
			}
			if (due.length < 50) break;
		}
		return `warned of ${sent} expiring albums`;
	}

	/** Samples every photographer's stored bytes for today (UK), for billing (step 21). */
	async function sampleUsage() {
		const sampled = await housekeeping.sampleUsage();
		return `sampled ${sampled} accounts`;
	}

	/** Rate-limit windows and sign-up claims past their expiry. */
	async function removeExpiredRecords() {
		const limits = await data.rateLimits.purgeExpired();
		const claims = await data.signup.purgeExpired();
		const client = await data.clientAccess.purgeExpired();
		const deletionCodes = await housekeeping.removeSpentDeletionCodes();
		// Online checkouts left unconfirmed, settled with Stripe (steps 28 and 30).
		const checkouts = settleCheckouts ? await settleCheckouts() : 0;
		// Stripe resends for up to 3 days; a month of records is plenty to catch duplicates.
		await data.stripeEvents.removeBefore(new Date(Date.now() - 30 * 24 * 3600_000));
		return `removed ${limits} rate-limit windows, ${claims} sign-up claims, ${client.sessions} client sessions, ${client.codes} client codes, ${deletionCodes} deletion codes, ${checkouts} checkouts settled`;
	}

	return {
		deleteQueuedFiles,
		purgeExpiredAlbums,
		cancelAbandonedUploads,
		backUpOriginals,
		checksumOriginals,
		makeWatermarkedCopies,
		warnOfExpiry,
		sampleUsage,
		removeExpiredRecords
	};
}

export type Tasks = ReturnType<typeof createTasks>;

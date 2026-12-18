import { removeSpentDeletionCodes } from './deletion.ts';
import {
	and,
	asc,
	eq,
	gt,
	inArray,
	isNotNull,
	isNull,
	lt,
	lte,
	ne,
	notExists,
	notInArray,
	or,
	sql
} from 'drizzle-orm';
import { newId } from '../ids.ts';
import { restoreCutoff, type Context, type Executor } from './context.ts';
import { EXPIRY_GRACE_DAYS, EXPIRY_WARNING_DAYS, ukToday } from '../../expiry.ts';
import {
	album,
	clientOrder,
	photo,
	photographer,
	photoUpload,
	printUpload,
	scheduledTask,
	storageDeletion,
	usageSnapshot,
	user,
	watermark
} from './schema.ts';

const DAY_MS = 24 * 3600_000;

// System housekeeping (step 8b). Deliberately unscoped: these functions find work across every
// photographer (albums past their restore window, abandoned uploads, originals to back up).
// They return IDs only; anything that changes a photographer's data is then done through
// forPhotographer(id), so the tenancy layer still does the deleting.

/** Unfinished uploads are cancelled after this long. */
export const ABANDONED_UPLOAD_HOURS = 24;

/** A file to delete; with a multipart ID, the unfinished upload is cancelled too. */
export type DeletionItem = { key: string; multipartId?: string | null };

/** Waits between attempts to delete a file: 1 min, doubling, at most 6 hours. Never gives up. */
export const deletionBackoffMs = (attempts: number) =>
	Math.min(60_000 * 2 ** Math.max(0, attempts - 1), 6 * 3_600_000);

/**
 * Queues files for deletion. Call inside the transaction that removes their rows, so the two
 * happen together or not at all.
 */
export async function queueDeletions(exec: Executor, now: Date, items: DeletionItem[]) {
	for (let i = 0; i < items.length; i += 500) {
		await exec.insert(storageDeletion).values(
			items.slice(i, i + 500).map((item) => ({
				id: newId(),
				objectKey: item.key,
				multipartId: item.multipartId ?? null,
				nextAttemptAt: now,
				createdAt: now
			}))
		);
	}
}

export function housekeepingFunctions(ctx: Context) {
	const { db } = ctx;

	return {
		/** Deletion codes that expired or ran out of tries (step 25). */
		removeSpentDeletionCodes: () => removeSpentDeletionCodes(ctx),
		deletions: {
			/** Due deletions, locked to the caller for `lockMs`. */
			async claim(limit: number, lockMs: number) {
				const token = newId();
				const now = ctx.now();
				await db
					.update(storageDeletion)
					.set({
						claimToken: token,
						lockedUntil: new Date(now.getTime() + lockMs),
						attempts: sql`least(${storageDeletion.attempts} + 1, 255)`
					})
					.where(
						and(
							lte(storageDeletion.nextAttemptAt, now),
							or(isNull(storageDeletion.lockedUntil), lt(storageDeletion.lockedUntil, now))
						)
					)
					.orderBy(asc(storageDeletion.nextAttemptAt), asc(storageDeletion.id))
					.limit(limit);
				return db.select().from(storageDeletion).where(eq(storageDeletion.claimToken, token));
			},

			/** Removes rows whose files are gone. */
			async done(ids: string[]) {
				if (ids.length) await db.delete(storageDeletion).where(inArray(storageDeletion.id, ids));
			},

			/** Puts rows back for a later try. */
			async retryLater(rows: { id: string; attempts: number }[], error: string) {
				const now = ctx.now().getTime();
				for (const row of rows) {
					await db
						.update(storageDeletion)
						.set({
							claimToken: null,
							lockedUntil: null,
							lastError: error.slice(0, 500),
							nextAttemptAt: new Date(now + deletionBackoffMs(row.attempts))
						})
						.where(eq(storageDeletion.id, row.id));
				}
			},

			async pending() {
				const [row] = await db
					.select({ n: sql<number>`count(*)`.mapWith(Number) })
					.from(storageDeletion);
				return row.n;
			}
		},

		/**
		 * Albums to delete for good: [{ photographerId, albumId }]. Deleted albums past their
		 * restore window, and albums that expired 30 days ago (step 20). Not while a print order
		 * from it is paid but not yet sent (step 35): its print files need the originals.
		 */
		expiredAlbums(limit: number) {
			const now = ctx.now();
			const printsToPost = db
				.select({ one: sql`1` })
				.from(clientOrder)
				.where(
					and(
						eq(clientOrder.albumId, album.id),
						gt(clientOrder.printCopies, 0),
						inArray(clientOrder.status, ['paid', 'in_progress'])
					)
				);
			return db
				.select({ photographerId: album.photographerId, albumId: album.id })
				.from(album)
				.where(
					and(
						or(
							and(isNotNull(album.deletedAt), lte(album.deletedAt, restoreCutoff(now))),
							and(
								isNotNull(album.expiresAt),
								lte(album.expiresAt, new Date(now.getTime() - EXPIRY_GRACE_DAYS * DAY_MS))
							)
						),
						notExists(printsToPost)
					)
				)
				.orderBy(asc(album.id))
				.limit(limit);
		},

		/**
		 * Records each photographer's stored original bytes for a UK day, once (step 21). Run
		 * hourly: a day already sampled is left alone, so a missed run is made up next hour.
		 */
		async sampleUsage(day: string = ukToday(ctx.now())) {
			const [result] = await db.execute(sql`
				insert ignore into ${usageSnapshot} (photographer_id, day, bytes, taken_at)
				select p.id, ${day}, coalesce(sum(ph.original_bytes + coalesce(ph.print_bytes, 0)), 0), ${ctx.now()}
				from ${photographer} p
				left join ${photo} ph on ph.photographer_id = p.id and ph.upload_status = 'ready'
				where not exists (
					select 1 from ${usageSnapshot} u where u.photographer_id = p.id and u.day = ${day}
				)
				group by p.id`);
			return (result as unknown as { affectedRows: number }).affectedRows;
		},

		/** Expiry warnings to the photographer, 14 days ahead (step 20). Sent once per date. */
		expiryWarnings: {
			/** Live albums expiring within 14 days whose photographer has not been told. */
			due(limit: number) {
				const now = ctx.now();
				return db
					.select({
						albumId: album.id,
						photographerId: album.photographerId,
						title: album.title,
						expiresAt: album.expiresAt,
						email: user.email,
						businessName: photographer.businessName
					})
					.from(album)
					.innerJoin(photographer, eq(photographer.id, album.photographerId))
					.innerJoin(user, eq(user.id, photographer.userId))
					.where(
						and(
							isNull(album.deletedAt),
							isNull(album.expiryWarnedAt),
							gt(album.expiresAt, now),
							lte(album.expiresAt, new Date(now.getTime() + EXPIRY_WARNING_DAYS * DAY_MS))
						)
					)
					.orderBy(asc(album.expiresAt), asc(album.id))
					.limit(limit);
			},

			/**
			 * Records the warning, unless the date changed since it was listed. False: changed,
			 * so the warning is not sent (the new date gets its own).
			 */
			async mark(albumId: string, expiresAt: Date) {
				const [result] = await db
					.update(album)
					.set({ expiryWarnedAt: ctx.now() })
					.where(
						and(eq(album.id, albumId), eq(album.expiresAt, expiresAt), isNull(album.expiryWarnedAt))
					);
				return result.affectedRows === 1;
			}
		},

		/**
		 * Uploads left unfinished for a day: [{ photographerId, photoId }]. Those in deleted
		 * albums are left to the album purge, which cancels them with the album.
		 */
		abandonedUploads(limit: number) {
			const cutoff = new Date(ctx.now().getTime() - ABANDONED_UPLOAD_HOURS * 3_600_000);
			return db
				.select({ photographerId: photoUpload.photographerId, photoId: photoUpload.photoId })
				.from(photoUpload)
				.innerJoin(photo, eq(photo.id, photoUpload.photoId))
				.innerJoin(album, eq(album.id, photo.albumId))
				.where(and(lte(photoUpload.createdAt, cutoff), isNull(album.deletedAt)))
				.orderBy(asc(photoUpload.createdAt))
				.limit(limit);
		},

		/** Print JPEG uploads left unfinished for a day (18 Dec 2026). */
		abandonedPrintUploads(limit: number) {
			const cutoff = new Date(ctx.now().getTime() - ABANDONED_UPLOAD_HOURS * 3_600_000);
			return (
				db
					.select({ photographerId: printUpload.photographerId, photoId: printUpload.photoId })
					.from(printUpload)
					// Those in deleted albums go when the album is purged; cancelling them would fail
					// (the photo is not in a live album) and keep them first in line for ever.
					.innerJoin(photo, eq(photo.id, printUpload.photoId))
					.innerJoin(album, eq(album.id, photo.albumId))
					.where(and(lte(printUpload.createdAt, cutoff), isNull(album.deletedAt)))
					.orderBy(asc(printUpload.createdAt))
					.limit(limit)
			);
		},

		/** Print JPEGs not yet copied to the backup bucket (18 Dec 2026). */
		printBackups: {
			due(limit: number, skip: string[] = []) {
				return db
					.select({ id: photo.id, key: photo.printKey, bytes: photo.printBytes })
					.from(photo)
					.where(
						and(
							isNotNull(photo.printKey),
							isNull(photo.printBackedUpAt),
							skip.length ? notInArray(photo.id, skip) : undefined
						)
					)
					.orderBy(asc(photo.id))
					.limit(limit) as Promise<{ id: string; key: string; bytes: number }[]>;
			},

			/** Marks each copied, unless its print JPEG was replaced meanwhile. */
			async markDone(done: { id: string; key: string }[]) {
				for (const { id, key } of done)
					await db
						.update(photo)
						.set({ printBackedUpAt: ctx.now() })
						.where(and(eq(photo.id, id), eq(photo.printKey, key)));
			}
		},

		backups: {
			/** Ready photos whose original has not been copied to the backup bucket yet. */
			due(limit: number, skip: string[] = []) {
				return db
					.select({
						id: photo.id,
						originalKey: photo.originalKey,
						originalBytes: photo.originalBytes
					})
					.from(photo)
					.where(
						and(
							isNull(photo.backedUpAt),
							eq(photo.uploadStatus, 'ready'),
							skip.length ? notInArray(photo.id, skip) : undefined
						)
					)
					.orderBy(asc(photo.createdAt), asc(photo.id))
					.limit(limit);
			},

			async markDone(photoIds: string[]) {
				if (photoIds.length === 0) return;
				await db
					.update(photo)
					.set({ backedUpAt: ctx.now() })
					.where(and(inArray(photo.id, photoIds), isNull(photo.backedUpAt)));
			}
		},

		checksums: {
			/** Ready photos whose original has no checksum yet (album zips, step 18). */
			due(limit: number, skip: string[] = []) {
				return db
					.select({
						id: photo.id,
						originalKey: photo.originalKey,
						originalBytes: photo.originalBytes
					})
					.from(photo)
					.where(
						and(
							isNull(photo.crc32),
							eq(photo.uploadStatus, 'ready'),
							skip.length ? notInArray(photo.id, skip) : undefined
						)
					)
					.orderBy(asc(photo.createdAt), asc(photo.id))
					.limit(limit);
			},

			/** Records an original's checksum. Never changes one already recorded. */
			async save(photoId: string, crc32: number) {
				await db
					.update(photo)
					.set({ crc32 })
					.where(and(eq(photo.id, photoId), isNull(photo.crc32)));
			}
		},

		watermarkCopies: {
			/**
			 * Ready photos in live watermarked albums whose copies are missing or were made with
			 * another watermark version. Albums are taken in turn, each in album order.
			 */
			due(limit: number, skip: string[] = []) {
				return db
					.select({
						photoId: photo.id,
						photographerId: photo.photographerId,
						previewKey: photo.previewKey,
						watermarkId: watermark.id,
						version: watermark.version,
						madeWith: photo.watermarkVersion
					})
					.from(photo)
					.innerJoin(album, eq(album.id, photo.albumId))
					.innerJoin(
						watermark,
						and(
							eq(watermark.id, album.watermarkId),
							eq(watermark.photographerId, album.photographerId)
						)
					)
					.where(
						and(
							eq(photo.uploadStatus, 'ready'),
							// A file without a preview has no picture to watermark.
							eq(photo.hasPreview, true),
							isNull(album.deletedAt),
							or(isNull(photo.watermarkVersion), ne(photo.watermarkVersion, watermark.version)),
							skip.length ? notInArray(photo.id, skip) : undefined
						)
					)
					.orderBy(asc(photo.albumId), asc(photo.position), asc(photo.id))
					.limit(limit);
			},

			/**
			 * Records a photo's new copies and queues the ones they replace. If the photo changed
			 * meanwhile (another container got there first, or it is gone), the new files are
			 * queued instead and false is returned.
			 */
			async save(
				photoId: string,
				madeWith: string | null,
				made: { version: string; previewKey: string; thumbKey: string }
			) {
				return db.transaction(async (tx) => {
					const [row] = await tx
						.select({
							version: photo.watermarkVersion,
							previewKey: photo.watermarkPreviewKey,
							thumbKey: photo.watermarkThumbKey
						})
						.from(photo)
						.where(eq(photo.id, photoId))
						.for('update');
					if (!row || row.version !== madeWith) {
						await queueDeletions(tx, ctx.now(), [{ key: made.previewKey }, { key: made.thumbKey }]);
						return false;
					}
					await tx
						.update(photo)
						.set({
							watermarkVersion: made.version,
							watermarkPreviewKey: made.previewKey,
							watermarkThumbKey: made.thumbKey
						})
						.where(eq(photo.id, photoId));
					const old = [row.previewKey, row.thumbKey].filter((k) => k !== null);
					await queueDeletions(
						tx,
						ctx.now(),
						old.map((key) => ({ key }))
					);
					return true;
				});
			}
		},

		tasks: {
			/** Adds a task the first time it is seen; leaves an existing one alone. */
			async ensure(name: string, firstRunAt: Date) {
				await db
					.insert(scheduledTask)
					.values({ name, nextRunAt: firstRunAt })
					.onDuplicateKeyUpdate({ set: { name: sql`${scheduledTask.name}` } });
			},

			/**
			 * Takes the task if it is due and nobody holds it. Returns a token, or null if another
			 * container has it (or it is not due).
			 */
			async take(name: string, lockMs: number) {
				const token = newId();
				const now = ctx.now();
				const [result] = await db
					.update(scheduledTask)
					.set({
						lockToken: token,
						lockedUntil: new Date(now.getTime() + lockMs),
						lastStartedAt: now
					})
					.where(
						and(
							eq(scheduledTask.name, name),
							lte(scheduledTask.nextRunAt, now),
							or(isNull(scheduledTask.lockedUntil), lt(scheduledTask.lockedUntil, now))
						)
					);
				return result.affectedRows === 1 ? token : null;
			},

			/** Releases the task and sets its next run. Ignored if the lock was lost meanwhile. */
			async finish(
				name: string,
				token: string,
				outcome: { nextRunAt: Date; result?: string; error?: string }
			) {
				await db
					.update(scheduledTask)
					.set({
						lockToken: null,
						lockedUntil: null,
						nextRunAt: outcome.nextRunAt,
						lastFinishedAt: ctx.now(),
						lastResult: outcome.result?.slice(0, 255) ?? null,
						lastError: outcome.error?.slice(0, 1000) ?? null
					})
					.where(and(eq(scheduledTask.name, name), eq(scheduledTask.lockToken, token)));
			},

			list: () => db.select().from(scheduledTask).orderBy(asc(scheduledTask.name))
		}
	};
}

export type Housekeeping = ReturnType<typeof housekeepingFunctions>;

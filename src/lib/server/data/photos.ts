import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { requireAlbum } from './albums.ts';
import { owned, type Context } from './context.ts';
import { InvalidInputError, NotFoundError, parseInput } from './errors.ts';
import { nextPhotoPosition, requireFolder } from './folders.ts';
import { assertSameSet, writePositions } from './ordering.ts';
import { album, photo } from './schema.ts';
import { queueDeletions } from './housekeeping.ts';
import { firstPhoto } from './uploads.ts';

const ids = z.array(z.string().regex(/^[0-9a-z]{25}$/)).max(10_000);

// Photos are created by uploads (uploads.ts). Unfinished uploads (pending) are left out of
// everything here.
const ready = eq(photo.uploadStatus, 'ready');
export function photoFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;

	return {
		/** Every photo in the album; group by folderId, each group ordered by position. */
		async list(albumId: string) {
			await requireAlbum(db, photographerId, albumId);
			return db
				.select()
				.from(photo)
				.where(and(owned(photo, photographerId), eq(photo.albumId, albumId), ready))
				.orderBy(asc(photo.position), asc(photo.id));
		},

		/**
		 * Reorders one group: the photos in `folderId`, or those in no folder when null.
		 * `photoIds` must be exactly that group's photos.
		 */
		async reorder(albumId: string, folderId: string | null, photoIds: string[]) {
			const list = parseInput(ids, photoIds);
			await db.transaction(async (tx) => {
				await requireAlbum(tx, photographerId, albumId);
				if (folderId) {
					const f = await requireFolder(tx, photographerId, folderId);
					if (f.albumId !== albumId) throw new NotFoundError('Folder');
				}
				const scope = and(owned(photo, photographerId), eq(photo.albumId, albumId), ready);
				const current = await tx
					.select({ id: photo.id })
					.from(photo)
					.where(and(scope, folderId ? eq(photo.folderId, folderId) : isNull(photo.folderId)));
				assertSameSet(
					current.map((r) => r.id),
					list,
					'photos'
				);
				await writePositions(tx, photo, list, scope);
			});
		},

		/** Moves photos (in the given order) to the end of a folder, or out of folders. */
		async move(albumId: string, photoIds: string[], folderId: string | null) {
			const list = parseInput(ids.min(1), photoIds);
			if (new Set(list).size !== list.length) throw new InvalidInputError('Duplicate photos');
			await db.transaction(async (tx) => {
				await requireAlbum(tx, photographerId, albumId);
				if (folderId) {
					const f = await requireFolder(tx, photographerId, folderId);
					if (f.albumId !== albumId) throw new NotFoundError('Folder');
				}
				const scope = and(owned(photo, photographerId), eq(photo.albumId, albumId), ready);
				const found = await tx
					.select({ id: photo.id })
					.from(photo)
					.where(and(scope, inArray(photo.id, list)));
				if (found.length !== list.length) throw new NotFoundError('Photo');

				const start = await nextPhotoPosition(tx, photographerId, albumId, folderId);
				await tx
					.update(photo)
					.set({ folderId })
					.where(and(scope, inArray(photo.id, list)));
				await writePositions(tx, photo, list, scope, start);
			});
		},

		/** Thumbnail keys of the given photos that this photographer owns (cover images). */
		async thumbKeys(photoIds: string[]) {
			const list = parseInput(ids, photoIds);
			if (list.length === 0) return [];
			return db
				.select({ id: photo.id, thumbKey: photo.thumbKey })
				.from(photo)
				.where(and(owned(photo, photographerId), inArray(photo.id, list), ready));
		},

		/**
		 * Deletes photos for good and queues their files for deletion. Returns the keys. If the cover went, the
		 * first remaining photo becomes the cover.
		 */
		async delete(albumId: string, photoIds: string[]) {
			const list = parseInput(ids.min(1), photoIds);
			return db.transaction(async (tx) => {
				const current = await requireAlbum(tx, photographerId, albumId);
				const scope = and(owned(photo, photographerId), eq(photo.albumId, albumId), ready);
				const rows = await tx
					.select({ o: photo.originalKey, p: photo.previewKey, t: photo.thumbKey })
					.from(photo)
					.where(and(scope, inArray(photo.id, list)));
				if (rows.length !== new Set(list).size) throw new NotFoundError('Photo');
				await tx.delete(photo).where(and(scope, inArray(photo.id, list)));
				const keys = rows.flatMap((r) => [r.o, r.p, r.t]);
				await queueDeletions(
					tx,
					ctx.now(),
					keys.map((key) => ({ key }))
				);
				if (current.coverPhotoId && list.includes(current.coverPhotoId)) {
					await tx
						.update(album)
						.set({ coverPhotoId: await firstPhoto(tx, photographerId, albumId) })
						.where(and(eq(album.id, albumId), owned(album, photographerId)));
				}
				return keys;
			});
		}
	};
}

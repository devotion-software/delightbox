import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { requireAlbum } from './albums.ts';
import { owned, type Context } from './context.ts';
import { InvalidInputError, NotFoundError, parseInput } from './errors.ts';
import { nextPhotoPosition, requireFolder } from './folders.ts';
import { assertSameSet, writePositions } from './ordering.ts';
import { photo } from './schema.ts';

const ids = z.array(z.string().regex(/^[0-9a-z]{25}$/)).max(10_000);

// Creating photos arrives with upload (step 8).
export function photoFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;

	return {
		/** Every photo in the album; group by folderId, each group ordered by position. */
		async list(albumId: string) {
			await requireAlbum(db, photographerId, albumId);
			return db
				.select()
				.from(photo)
				.where(and(owned(photo, photographerId), eq(photo.albumId, albumId)))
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
				const scope = and(owned(photo, photographerId), eq(photo.albumId, albumId));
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
				const scope = and(owned(photo, photographerId), eq(photo.albumId, albumId));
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
		}
	};
}

import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { requireAlbum } from './albums.ts';
import { lockPhotographer } from './billing.ts';
import { owned, type Context } from './context.ts';
import { ConflictError, InvalidInputError, NotFoundError, parseInput } from './errors.ts';
import { requireFolder } from './folders.ts';
import { writePositions } from './ordering.ts';
import { album, photo, printUpload } from './schema.ts';
import { queueDeletions } from './housekeeping.ts';
import { firstPhoto } from './uploads.ts';

const id = z.string().regex(/^[0-9a-z]{25}$/);
const ids = z.array(id).max(10_000);
const placeInput = z.strictObject({
	photoIds: ids.min(1),
	folderId: id.nullable(),
	beforePhotoId: id.nullable()
});

const sellingInput = z.strictObject({
	downloadable: z.boolean().optional(),
	printable: z.boolean().optional()
});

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
		 * The photos of an order's prints (step 35), even in a deleted album still in its restore
		 * window: print files are owed for paid orders. Only this photographer's, in that album.
		 */
		async forPrints(albumId: string, photoIds: string[]) {
			if (photoIds.length === 0) return [];
			return db
				.select()
				.from(photo)
				.where(
					and(
						owned(photo, photographerId),
						eq(photo.albumId, albumId),
						inArray(photo.id, photoIds),
						ready
					)
				);
		},

		/**
		 * Puts photos, in the order given, into a folder (or no folder when null): just before
		 * `beforePhotoId`, or at the end when that is null. One call covers reordering within a
		 * group, moving between groups and moving several photos at once.
		 *
		 * The place is given relative to another photo rather than as a full list, so it cannot
		 * undo changes made meanwhile elsewhere. If `beforePhotoId` is no longer in that group,
		 * it raises ConflictError 'stale_position' and the caller should reload.
		 */
		async place(
			albumId: string,
			input: { photoIds: string[]; folderId: string | null; beforePhotoId: string | null }
		) {
			const { photoIds: list, folderId, beforePhotoId } = parseInput(placeInput, input);
			if (new Set(list).size !== list.length) throw new InvalidInputError('Duplicate photos');
			if (beforePhotoId && list.includes(beforePhotoId)) {
				throw new InvalidInputError('A photo cannot be placed before itself');
			}
			await db.transaction(async (tx) => {
				await requireAlbum(tx, photographerId, albumId);
				if (folderId) {
					const f = await requireFolder(tx, photographerId, folderId);
					if (f.albumId !== albumId) throw new NotFoundError('Folder');
				}
				const scope = and(owned(photo, photographerId), eq(photo.albumId, albumId), ready);
				const lookup = beforePhotoId ? [...list, beforePhotoId] : list;
				const found = await tx
					.select({ id: photo.id, folderId: photo.folderId })
					.from(photo)
					.where(and(scope, inArray(photo.id, lookup)));
				if (found.length !== lookup.length) throw new NotFoundError('Photo');
				const anchor = found.find((r) => r.id === beforePhotoId);
				if (anchor && anchor.folderId !== folderId) {
					throw new ConflictError('stale_position', 'That photo has moved to another folder');
				}

				const inGroup = folderId ? eq(photo.folderId, folderId) : isNull(photo.folderId);
				const group = await tx
					.select({ id: photo.id })
					.from(photo)
					.where(and(scope, inGroup))
					.orderBy(asc(photo.position), asc(photo.id));
				const moving = new Set(list);
				const rest = group.map((r) => r.id).filter((id) => !moving.has(id));
				const at = anchor ? rest.indexOf(anchor.id) : rest.length;
				const order = [...rest.slice(0, at), ...list, ...rest.slice(at)];

				await tx
					.update(photo)
					.set({ folderId })
					.where(and(scope, inArray(photo.id, list)));
				// Groups the photos left keep their order; their gaps in position are harmless.
				await writePositions(tx, photo, order, scope);
			});
		},

		/** One finished photo in this album (downloads). NotFoundError for any other. */
		async get(albumId: string, photoId: string) {
			await requireAlbum(db, photographerId, albumId);
			const [row] = await db
				.select()
				.from(photo)
				.where(
					and(
						owned(photo, photographerId),
						eq(photo.albumId, albumId),
						eq(photo.id, photoId),
						ready
					)
				);
			if (!row) throw new NotFoundError('Photo');
			return row;
		},

		/**
		 * How many of the album's photos have copies with this watermark version, of how many
		 * (the album page's "Watermarking 120 of 500").
		 */
		async watermarkProgress(albumId: string, version: string) {
			await requireAlbum(db, photographerId, albumId);
			const [row] = await db
				.select({
					total: sql<number>`count(*)`.mapWith(Number),
					done: sql<number>`sum(${photo.watermarkVersion} <=> ${version})`.mapWith(Number)
				})
				.from(photo)
				.where(and(owned(photo, photographerId), eq(photo.albumId, albumId), ready));
			return { done: row.done || 0, total: row.total };
		},

		/** Thumbnail keys of the given photos that this photographer owns (cover images). */
		async thumbKeys(photoIds: string[]) {
			const list = parseInput(ids, photoIds);
			if (list.length === 0) return [];
			return db
				.select({ id: photo.id, thumbKey: photo.thumbKey })
				.from(photo)
				.where(
					and(
						owned(photo, photographerId),
						inArray(photo.id, list),
						ready,
						eq(photo.hasPreview, true)
					)
				);
		},

		/**
		 * Per-file selling (18 Dec 2026): whether each photo can be downloaded (free or bought,
		 * as the album says) and offered for prints. Returns how many changed.
		 */
		async setSelling(
			albumId: string,
			photoIds: string[],
			values: { downloadable?: boolean; printable?: boolean }
		) {
			const list = parseInput(ids.min(1), photoIds);
			const changes = parseInput(sellingInput, values);
			if (Object.keys(changes).length === 0) throw new InvalidInputError('Nothing to change', []);
			return db.transaction(async (tx) => {
				await requireAlbum(tx, photographerId, albumId);
				const scope = and(
					owned(photo, photographerId),
					eq(photo.albumId, albumId),
					ready,
					inArray(photo.id, list)
				);
				const found = await tx.select({ id: photo.id }).from(photo).where(scope);
				if (found.length !== new Set(list).size) throw new NotFoundError('Photo');
				await tx.update(photo).set(changes).where(scope);
				return found.length;
			});
		},

		/**
		 * Deletes photos for good and queues their files for deletion. Returns the keys. If the cover went, the
		 * first remaining photo becomes the cover.
		 */
		async delete(albumId: string, photoIds: string[]) {
			const list = parseInput(ids.min(1), photoIds);
			return db.transaction(async (tx) => {
				// Print JPEG uploads start under this lock: none can begin between reading the
				// photos' files and deleting them (its file would never be removed).
				await lockPhotographer(tx, photographerId);
				const current = await requireAlbum(tx, photographerId, albumId);
				const scope = and(owned(photo, photographerId), eq(photo.albumId, albumId), ready);
				const rows = await tx
					.select({
						o: photo.originalKey,
						p: photo.previewKey,
						t: photo.thumbKey,
						wp: photo.watermarkPreviewKey,
						wt: photo.watermarkThumbKey,
						pr: photo.printKey,
						pu: printUpload.key
					})
					.from(photo)
					.leftJoin(printUpload, eq(printUpload.photoId, photo.id))
					.where(and(scope, inArray(photo.id, list)));
				if (rows.length !== new Set(list).size) throw new NotFoundError('Photo');
				await tx.delete(photo).where(and(scope, inArray(photo.id, list)));
				const keys = rows.flatMap((r) =>
					[r.o, r.p, r.t, r.wp, r.wt, r.pr, r.pu].filter((k) => k !== null)
				);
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

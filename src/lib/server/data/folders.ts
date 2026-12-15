import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { requireAlbum } from './albums.ts';
import { owned, type Context, type Executor } from './context.ts';
import { NotFoundError, parseInput } from './errors.ts';
import { assertSameSet, writePositions } from './ordering.ts';
import { folder, photo } from './schema.ts';

const name = z.string().trim().min(1).max(120);

/** A folder owned by this photographer, in a live album. */
export async function requireFolder(exec: Executor, photographerId: string, folderId: string) {
	const [row] = await exec
		.select()
		.from(folder)
		.where(and(eq(folder.id, folderId), owned(folder, photographerId)));
	if (!row) throw new NotFoundError('Folder');
	await requireAlbum(exec, photographerId, row.albumId).catch(() => {
		throw new NotFoundError('Folder');
	});
	return row;
}

/** Next position at the end of a photo group (a folder, or no folder). */
export async function nextPhotoPosition(
	exec: Executor,
	photographerId: string,
	albumId: string,
	folderId: string | null
) {
	const [row] = await exec
		.select({ max: sql<number | null>`max(${photo.position})` })
		.from(photo)
		.where(
			and(
				owned(photo, photographerId),
				eq(photo.albumId, albumId),
				folderId ? eq(photo.folderId, folderId) : isNull(photo.folderId)
			)
		);
	return row.max === null ? 0 : Number(row.max) + 1;
}

export function folderFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;

	return {
		/** In display order, with photo counts. */
		async list(albumId: string) {
			await requireAlbum(db, photographerId, albumId);
			const rows = await db
				.select()
				.from(folder)
				.where(and(owned(folder, photographerId), eq(folder.albumId, albumId)))
				.orderBy(asc(folder.position), asc(folder.id));
			const counts = await db
				.select({ folderId: photo.folderId, n: sql<number>`count(*)`.mapWith(Number) })
				.from(photo)
				.where(
					and(
						owned(photo, photographerId),
						eq(photo.albumId, albumId),
						eq(photo.uploadStatus, 'ready')
					)
				)
				.groupBy(photo.folderId);
			const byFolder = new Map(counts.map((c) => [c.folderId, c.n]));
			return rows.map((f) => ({ ...f, photoCount: byFolder.get(f.id) ?? 0 }));
		},

		async create(albumId: string, folderName: string) {
			const value = parseInput(name, folderName);
			return db.transaction(async (tx) => {
				await requireAlbum(tx, photographerId, albumId);
				const [row] = await tx
					.select({ max: sql<number | null>`max(${folder.position})` })
					.from(folder)
					.where(and(owned(folder, photographerId), eq(folder.albumId, albumId)));
				const position = row.max === null ? 0 : Number(row.max) + 1;
				const [created] = await tx
					.insert(folder)
					.values({ photographerId, albumId, name: value, position })
					.$returningId();
				return requireFolder(tx, photographerId, created.id);
			});
		},

		async rename(folderId: string, folderName: string) {
			const value = parseInput(name, folderName);
			await requireFolder(db, photographerId, folderId);
			await db
				.update(folder)
				.set({ name: value })
				.where(and(eq(folder.id, folderId), owned(folder, photographerId)));
		},

		/** `ids` must be every folder in the album, in the new order. */
		async reorder(albumId: string, ids: string[]) {
			await db.transaction(async (tx) => {
				await requireAlbum(tx, photographerId, albumId);
				const scope = and(owned(folder, photographerId), eq(folder.albumId, albumId));
				const current = await tx.select({ id: folder.id }).from(folder).where(scope);
				assertSameSet(
					current.map((r) => r.id),
					ids,
					'folders'
				);
				await writePositions(tx, folder, ids, scope);
			});
		},

		/** The folder's photos are kept: they move to the end of the no-folder group. */
		async delete(folderId: string) {
			await db.transaction(async (tx) => {
				const f = await requireFolder(tx, photographerId, folderId);
				const photos = await tx
					.select({ id: photo.id })
					.from(photo)
					.where(and(owned(photo, photographerId), eq(photo.folderId, folderId)))
					.orderBy(asc(photo.position), asc(photo.id));
				if (photos.length > 0) {
					const start = await nextPhotoPosition(tx, photographerId, f.albumId, null);
					const scope = and(owned(photo, photographerId), eq(photo.albumId, f.albumId));
					await tx
						.update(photo)
						.set({ folderId: null })
						.where(and(scope, eq(photo.folderId, folderId)));
					await writePositions(
						tx,
						photo,
						photos.map((p) => p.id),
						scope,
						start
					);
				}
				await tx.delete(folder).where(and(eq(folder.id, folderId), owned(folder, photographerId)));
			});
		}
	};
}

import { and, eq } from 'drizzle-orm';
import { owned, type Context, type Executor } from './context.ts';
import { NotFoundError } from './errors.ts';
import { album, photo, photographer } from './schema.ts';

/** Stored files to delete once the rows are gone. Deleting them arrives in step 8. */
export type StorageKeys = string[];

async function photoKeys(exec: Executor, where: ReturnType<typeof and>): Promise<StorageKeys> {
	const rows = await exec
		.select({ o: photo.originalKey, p: photo.previewKey, t: photo.thumbKey })
		.from(photo)
		.where(where);
	return rows.flatMap((r) => [r.o, r.p, r.t]);
}

/**
 * Permanent deletion. Photos go first: a folder holding photos cannot be deleted, so the
 * album's cascade would be refused otherwise (see schema.ts).
 */
export function purgeFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;

	return {
		/** Deletes an album (live or deleted) and its folders and photos. */
		album(albumId: string): Promise<StorageKeys> {
			return db.transaction(async (tx) => {
				const where = and(eq(album.id, albumId), owned(album, photographerId));
				const [row] = await tx.select({ id: album.id }).from(album).where(where);
				if (!row) throw new NotFoundError('Album');
				const photos = and(owned(photo, photographerId), eq(photo.albumId, albumId));
				const keys = await photoKeys(tx, photos);
				await tx.delete(photo).where(photos);
				await tx.delete(album).where(where);
				return keys;
			});
		},

		/** Deletes the photographer and everything they own (account deletion). */
		account(): Promise<StorageKeys> {
			return db.transaction(async (tx) => {
				const photos = owned(photo, photographerId);
				const keys = await photoKeys(tx, and(photos));
				await tx.delete(photo).where(photos);
				const [result] = await tx.delete(photographer).where(eq(photographer.id, photographerId));
				if (result.affectedRows === 0) throw new NotFoundError('Photographer');
				return keys;
			});
		}
	};
}

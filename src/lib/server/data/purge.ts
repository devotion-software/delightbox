import { and, eq } from 'drizzle-orm';
import { owned, type Context, type Executor } from './context.ts';
import { NotFoundError } from './errors.ts';
import { queueDeletions } from './housekeeping.ts';
import { album, photo, photographer, photoUpload, uploadedFont } from './schema.ts';

/** Stored files that were queued for deletion (returned for tests and logs). */
export type StorageKeys = string[];

/** Queues the photos' files, and cancels unfinished multipart uploads among them. */
async function queuePhotoFiles(
	exec: Executor,
	now: Date,
	where: ReturnType<typeof and>
): Promise<StorageKeys> {
	const rows = await exec
		.select({
			o: photo.originalKey,
			p: photo.previewKey,
			t: photo.thumbKey,
			multipartId: photoUpload.multipartId
		})
		.from(photo)
		.leftJoin(photoUpload, eq(photoUpload.photoId, photo.id))
		.where(where);
	await queueDeletions(
		exec,
		now,
		rows.flatMap((r) => [{ key: r.o, multipartId: r.multipartId }, { key: r.p }, { key: r.t }])
	);
	return rows.flatMap((r) => [r.o, r.p, r.t]);
}

/**
 * Permanent deletion. Files are queued for deletion in the same transaction (step 8b), so they
 * go even if storage is down right now. Photos go first: a folder holding photos cannot be deleted, so the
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
				const keys = await queuePhotoFiles(tx, ctx.now(), photos);
				await tx.delete(photo).where(photos);
				await tx.delete(album).where(where);
				return keys;
			});
		},

		/** Deletes the photographer and everything they own (account deletion). */
		account(): Promise<StorageKeys> {
			return db.transaction(async (tx) => {
				const photos = owned(photo, photographerId);
				const keys = await queuePhotoFiles(tx, ctx.now(), and(photos));
				const [me] = await tx
					.select({ logoKey: photographer.logoKey })
					.from(photographer)
					.where(eq(photographer.id, photographerId));
				if (me?.logoKey) {
					await queueDeletions(tx, ctx.now(), [{ key: me.logoKey }]);
					keys.push(me.logoKey);
				}
				const fonts = await tx
					.select({ key: uploadedFont.objectKey })
					.from(uploadedFont)
					.where(owned(uploadedFont, photographerId));
				if (fonts.length) {
					await queueDeletions(tx, ctx.now(), fonts);
					keys.push(...fonts.map((f) => f.key));
				}
				await tx.delete(photo).where(photos);
				const [result] = await tx.delete(photographer).where(eq(photographer.id, photographerId));
				if (result.affectedRows === 0) throw new NotFoundError('Photographer');
				return keys;
			});
		}
	};
}

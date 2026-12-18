import { and, eq } from 'drizzle-orm';
import { owned, type Context, type Executor } from './context.ts';
import { NotFoundError } from './errors.ts';
import { queueDeletions } from './housekeeping.ts';
import {
	album,
	albumCategoryLink,
	photo,
	photoUpload,
	photographer,
	printUpload,
	uploadedFont,
	user,
	watermark
} from './schema.ts';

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
			wp: photo.watermarkPreviewKey,
			wt: photo.watermarkThumbKey,
			pr: photo.printKey,
			pu: printUpload.key,
			multipartId: photoUpload.multipartId
		})
		.from(photo)
		.leftJoin(photoUpload, eq(photoUpload.photoId, photo.id))
		.leftJoin(printUpload, eq(printUpload.photoId, photo.id))
		.where(where);
	/** Watermarked copies and print JPEGs (finished or on their way up). */
	const copies = (r: (typeof rows)[number]) =>
		[r.wp, r.wt, r.pr, r.pu].filter((k) => k !== null).map((key) => ({ key }));
	await queueDeletions(
		exec,
		now,
		rows.flatMap((r) => [
			{ key: r.o, multipartId: r.multipartId },
			{ key: r.p },
			{ key: r.t },
			...copies(r)
		])
	);
	return rows.flatMap((r) => [r.o, r.p, r.t, ...copies(r).map((c) => c.key)]);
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
					.select({ logoKey: photographer.logoKey, iconKey: photographer.iconKey })
					.from(photographer)
					.where(eq(photographer.id, photographerId));
				for (const key of [me?.logoKey, me?.iconKey]) {
					if (!key) continue;
					await queueDeletions(tx, ctx.now(), [{ key }]);
					keys.push(key);
				}
				const fonts = await tx
					.select({ key: uploadedFont.objectKey })
					.from(uploadedFont)
					.where(owned(uploadedFont, photographerId));
				if (fonts.length) {
					await queueDeletions(tx, ctx.now(), fonts);
					keys.push(...fonts.map((f) => f.key));
				}
				// Watermarks' logo copies. Albums let go of their watermark first, so the
				// cascades from the photographer do not trip over each other.
				const marks = await tx
					.select({ key: watermark.logoKey })
					.from(watermark)
					.where(owned(watermark, photographerId));
				const logos = marks.flatMap((m) => (m.key ? [{ key: m.key }] : []));
				if (logos.length) {
					await queueDeletions(tx, ctx.now(), logos);
					keys.push(...logos.map((l) => l.key));
				}
				await tx.update(album).set({ watermarkId: null }).where(owned(album, photographerId));
				// Category links hang off both albums and categories: clear them first, as above.
				await tx.delete(albumCategoryLink).where(owned(albumCategoryLink, photographerId));
				await tx.delete(photo).where(photos);
				const [owner] = await tx
					.select({ userId: photographer.userId })
					.from(photographer)
					.where(eq(photographer.id, photographerId));
				const [result] = await tx.delete(photographer).where(eq(photographer.id, photographerId));
				if (result.affectedRows === 0) throw new NotFoundError('Photographer');
				// Then its sign-in (step 25): sessions, passkeys and linked accounts cascade with it.
				if (owner?.userId) await tx.delete(user).where(eq(user.id, owner.userId));
				return keys;
			});
		}
	};
}

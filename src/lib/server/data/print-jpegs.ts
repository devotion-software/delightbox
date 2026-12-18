import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { newUrlKey } from '../ids.ts';
import { lockPhotographer, uploadBlockFor } from './billing.ts';
import { owned, type Context, type Executor } from './context.ts';
import { ConflictError, NotFoundError, parseInput } from './errors.ts';
import { queueDeletions } from './housekeeping.ts';
import { album, photo, printUpload } from './schema.ts';

// Print JPEGs (18 Dec 2026): a JPEG the photographer uploads for a file, printed from instead
// of the original. Needed for anything that is not a JPEG; optional for a JPEG (a print-tuned
// edit, say). Never shown or given to clients. Its bytes count towards storage like originals.
// The browser sends it straight to storage; uploads.ts checks it before it replaces any print
// JPEG the photo had.

const MB = 1_000_000;
/** Largest print JPEG: far above any real one (a 100-megapixel JPEG is about 60 MB). */
export const MAX_PRINT_JPEG_BYTES = 500 * MB;

const startInput = z.strictObject({
	bytes: z.number().int().min(1).max(MAX_PRINT_JPEG_BYTES)
});
export type StartPrintJpegInput = z.input<typeof startInput>;

/** A new, unguessable key in the photo's own folder, so each print JPEG gets its own. */
const printKeyFor = (originalKey: string) =>
	`${originalKey.slice(0, originalKey.lastIndexOf('/'))}/print-${newUrlKey()}.jpg`;

/** A ready photo of this photographer's, in a live album. */
async function requirePhoto(exec: Executor, photographerId: string, photoId: string) {
	const [row] = await exec
		.select({ photo })
		.from(photo)
		.innerJoin(album, eq(album.id, photo.albumId))
		.where(
			and(
				eq(photo.id, photoId),
				owned(photo, photographerId),
				eq(photo.uploadStatus, 'ready'),
				isNull(album.deletedAt)
			)
		);
	if (!row) throw new NotFoundError('Photo');
	return row.photo;
}

export function printJpegFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;

	/**
	 * The unfinished upload for a photo. With `key`, it must still be that upload: a newer one
	 * started meanwhile (another tab, say) has not been checked.
	 */
	async function requireUpload(exec: Executor, photoId: string, key?: string) {
		const p = await requirePhoto(exec, photographerId, photoId);
		const [upload] = await exec
			.select()
			.from(printUpload)
			.where(and(eq(printUpload.photoId, photoId), owned(printUpload, photographerId)));
		if (!upload) throw new NotFoundError('Print JPEG upload');
		if (key !== undefined && upload.key !== key)
			throw new ConflictError(
				'print_jpeg_replaced',
				'Another print JPEG was started for this photo meanwhile. Upload it again.'
			);
		return { photo: p, upload };
	}

	return {
		/**
		 * Starts uploading a print JPEG for a photo; any unfinished one for it is replaced. The
		 * storage checks (spending cap, card, unpaid bills) apply as for any upload.
		 */
		async start(
			photoId: string,
			input: StartPrintJpegInput,
			billing: { cardRequired: boolean } = { cardRequired: false }
		) {
			const { bytes } = parseInput(startInput, input);
			return db.transaction(async (tx) => {
				await lockPhotographer(tx, photographerId);
				const p = await requirePhoto(tx, photographerId, photoId);
				// Clients choose a print's crop on the preview: a file without one cannot be printed.
				if (!p.hasPreview)
					throw new ConflictError(
						'no_preview',
						'This file has no preview for clients to choose a crop from, so it cannot be printed.'
					);
				const [old] = await tx
					.select()
					.from(printUpload)
					.where(and(eq(printUpload.photoId, photoId), owned(printUpload, photographerId)));
				if (old) {
					await tx.delete(printUpload).where(eq(printUpload.photoId, photoId));
					await queueDeletions(tx, ctx.now(), [{ key: old.key }]);
				}
				const block = await uploadBlockFor(tx, photographerId, bytes, billing);
				if (block) throw new ConflictError(block.code, block.message);
				const upload = {
					photoId,
					photographerId,
					key: printKeyFor(p.originalKey),
					bytes,
					createdAt: ctx.now()
				};
				await tx.insert(printUpload).values(upload);
				return { photo: p, upload };
			});
		},

		/** The unfinished print JPEG upload for a photo. */
		get: (photoId: string) => requireUpload(db, photoId),

		/**
		 * Makes the checked print JPEG (`key`) the photo's, and queues the one it replaces for
		 * deletion. `width` and `height` are its size as shown (after its orientation).
		 * Conflict `print_jpeg_replaced` when a newer upload was started after the check.
		 */
		async finish(photoId: string, key: string, size: { width: number; height: number }) {
			return db.transaction(async (tx) => {
				// Every change to a photo's print JPEG takes this lock, so they happen one at a time.
				await lockPhotographer(tx, photographerId);
				const { photo: p, upload } = await requireUpload(tx, photoId, key);
				await tx
					.update(photo)
					.set({
						printKey: upload.key,
						printBytes: upload.bytes,
						printWidth: size.width,
						printHeight: size.height,
						printBackedUpAt: null
					})
					.where(and(eq(photo.id, photoId), owned(photo, photographerId)));
				await tx.delete(printUpload).where(eq(printUpload.photoId, photoId));
				if (p.printKey) await queueDeletions(tx, ctx.now(), [{ key: p.printKey }]);
				return { ...p, printKey: upload.key, printBytes: upload.bytes, ...dims(size) };
			});
		},

		/**
		 * Stops an unfinished upload and queues whatever arrived for deletion. With `key`, only
		 * if it is still that upload.
		 */
		async cancel(photoId: string, key?: string) {
			return db.transaction(async (tx) => {
				await lockPhotographer(tx, photographerId);
				const { upload } = await requireUpload(tx, photoId, key);
				await tx.delete(printUpload).where(eq(printUpload.photoId, photoId));
				await queueDeletions(tx, ctx.now(), [{ key: upload.key }]);
				return [upload.key];
			});
		},

		/** Removes the photo's print JPEG; a non-JPEG file can then no longer be printed. */
		async remove(photoId: string) {
			return db.transaction(async (tx) => {
				await lockPhotographer(tx, photographerId);
				const p = await requirePhoto(tx, photographerId, photoId);
				if (!p.printKey) throw new NotFoundError('Print JPEG');
				await tx
					.update(photo)
					.set({
						printKey: null,
						printBytes: null,
						printWidth: null,
						printHeight: null,
						printBackedUpAt: null
					})
					.where(and(eq(photo.id, photoId), owned(photo, photographerId)));
				await queueDeletions(tx, ctx.now(), [{ key: p.printKey }]);
				return [p.printKey];
			});
		}
	};
}

const dims = (size: { width: number; height: number }) => ({
	printWidth: size.width,
	printHeight: size.height
});

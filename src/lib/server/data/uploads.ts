import { lockPhotographer, uploadBlockFor } from './billing.ts';
import { and, asc, count, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { newId } from '../ids.ts';
import { requireAlbum } from './albums.ts';
import { owned, type Context, type Executor } from './context.ts';
import { ConflictError, NotFoundError, parseInput } from './errors.ts';
import { nextPhotoPosition, requireFolder } from './folders.ts';
import { queueDeletions } from './housekeeping.ts';
import { album, metadataKindsSchema, photo, photoUpload } from './schema.ts';

// Uploads (step 8). The browser sends files straight to storage; these functions keep the
// database side: a pending photo row from the start, made ready once the files are checked.

const MB = 1_000_000;
const MiB = 1024 * 1024;
/** Largest file accepted, of any type (owner, 17 Dec 2026). */
export const MAX_ORIGINAL_BYTES = 100_000 * MB;
/** Originals above this go up in parts. */
export const SINGLE_UPLOAD_MAX_BYTES = 16 * MiB;
/** Smallest part size for multipart uploads (all parts but the last must be equal on R2). */
export const PART_BYTES = 8 * MiB;
/** Most parts in one multipart upload (R2 and S3). */
export const MAX_PARTS = 10_000;

/** Part size for a file: 8 MiB, or more (in whole MiB) so it fits in 10,000 parts. */
export const partBytesFor = (bytes: number) =>
	Math.max(PART_BYTES, Math.ceil(bytes / MAX_PARTS / MiB) * MiB);

/** Types the browser may declare for an original: a JPEG it has checked, or anything else. */
export const ORIGINAL_UPLOAD_TYPES = ['image/jpeg', 'application/octet-stream'] as const;
/** Unfinished uploads one account may have at once. */
export const MAX_PENDING_UPLOADS = 1000;

const id = z.string().regex(/^[0-9a-z]{25}$/);
const startInput = z
	.strictObject({
		filename: z.string().trim().min(1).max(255),
		originalBytes: z.number().int().min(1).max(MAX_ORIGINAL_BYTES),
		/**
		 * How the original is sent: image/jpeg (the default, as before 17 Dec 2026) for a JPEG,
		 * application/octet-stream for any other file. The server reads the real type itself.
		 */
		contentType: z.enum(ORIGINAL_UPLOAD_TYPES).optional(),
		/** False: no preview or thumbnail is sent; sizes and dimensions are then 0. */
		hasPreview: z.boolean().optional(),
		previewBytes: z
			.number()
			.int()
			.min(0)
			.max(20 * MB),
		thumbBytes: z
			.number()
			.int()
			.min(0)
			.max(5 * MB),
		width: z.number().int().min(0).max(100_000),
		height: z.number().int().min(0).max(100_000),
		takenAt: z.iso.datetime({ offset: true }).nullable().optional(),
		/**
		 * The kinds of metadata the browser removed (17 Dec 2026). With dates removed, takenAt
		 * is not kept either.
		 */
		metadataRemoved: metadataKindsSchema.optional(),
		folderId: id.nullable().optional(),
		fingerprint: z
			.string()
			.min(1)
			.max(100)
			.regex(/^[\w.:-]+$/)
	})
	.superRefine((v, ctx) => {
		const withPreview = v.hasPreview ?? true;
		const fields = ['previewBytes', 'thumbBytes', 'width', 'height'] as const;
		for (const field of fields) {
			if (withPreview ? v[field] < 1 : v[field] !== 0)
				ctx.addIssue({
					code: 'custom',
					path: [field],
					message: withPreview ? 'Must be at least 1' : 'Must be 0 when there is no preview'
				});
		}
	});
export type StartUploadInput = z.input<typeof startInput>;

/** The file name's extension, if it is a plain one, for the original's storage key. */
const keyExtension = (filename: string) => {
	const ext = /\.([a-z0-9]{1,10})$/i.exec(filename)?.[1];
	return ext ? `.${ext.toLowerCase()}` : '';
};

/** Where a photo's three files live. Not secret (the bucket is private) but not guessable. */
export const photoKeys = (
	photographerId: string,
	albumId: string,
	photoId: string,
	filename = 'original.jpg'
) => {
	const base = `${photographerId}/${albumId}/${photoId}`;
	return {
		originalKey: `${base}/original${keyExtension(filename)}`,
		previewKey: `${base}/preview.jpg`,
		thumbKey: `${base}/thumb.jpg`
	};
};

const ready = eq(photo.uploadStatus, 'ready');
const pending = eq(photo.uploadStatus, 'pending');

async function requirePending(exec: Executor, photographerId: string, photoId: string) {
	const [row] = await exec
		.select({ photo, upload: photoUpload })
		.from(photo)
		.innerJoin(photoUpload, eq(photoUpload.photoId, photo.id))
		.innerJoin(album, eq(album.id, photo.albumId))
		.where(
			and(eq(photo.id, photoId), owned(photo, photographerId), pending, isNull(album.deletedAt))
		);
	if (!row) throw new NotFoundError('Upload');
	return row;
}

/** First photo with a preview in display order: loose photos first, then folders' photos. */
export async function firstPhoto(exec: Executor, photographerId: string, albumId: string) {
	const [row] = await exec
		.select({ id: photo.id })
		.from(photo)
		.where(
			and(
				owned(photo, photographerId),
				eq(photo.albumId, albumId),
				ready,
				eq(photo.hasPreview, true)
			)
		)
		.orderBy(sql`${photo.folderId} is not null`, asc(photo.position), asc(photo.id))
		.limit(1);
	return row?.id ?? null;
}

export function uploadFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;

	return {
		/**
		 * Starts an upload, or returns the unfinished one for the same file (same name,
		 * size and modified time) so it can carry on. Refuses a photo already in the album.
		 */
		async start(
			albumId: string,
			input: StartUploadInput,
			/** Card payments are on: storing more than 1 GB needs a card (step 23). */
			billing: { cardRequired: boolean } = { cardRequired: false }
		) {
			const values = parseInput(startInput, input);
			const folderId = values.folderId ?? null;
			return db.transaction(async (tx) => {
				// First: uploads started together are then checked one at a time (step 23).
				await lockPhotographer(tx, photographerId);
				await requireAlbum(tx, photographerId, albumId);
				if (folderId) {
					const f = await requireFolder(tx, photographerId, folderId);
					if (f.albumId !== albumId) throw new NotFoundError('Folder');
				}
				const sameFile = and(
					owned(photo, photographerId),
					eq(photo.albumId, albumId),
					eq(photo.filename, values.filename),
					eq(photo.originalBytes, values.originalBytes)
				);
				const [existing] = await tx
					.select({ photo, upload: photoUpload })
					.from(photo)
					.leftJoin(photoUpload, eq(photoUpload.photoId, photo.id))
					.where(sameFile)
					.limit(1);
				if (existing?.photo.uploadStatus === 'ready') {
					throw new ConflictError('duplicate', `${values.filename} is already in this album`);
				}
				if (existing?.upload && existing.upload.fingerprint === values.fingerprint) {
					return { photo: existing.photo, upload: existing.upload, resumed: true };
				}

				// Spending cap, card and unpaid bills (step 23). Resuming, above, is never stopped.
				const block = await uploadBlockFor(tx, photographerId, values.originalBytes, billing);
				if (block) throw new ConflictError(block.code, block.message);

				const [{ n }] = await tx
					.select({ n: count() })
					.from(photoUpload)
					.where(owned(photoUpload, photographerId));
				if (n >= MAX_PENDING_UPLOADS) {
					throw new ConflictError(
						'too_many_uploads',
						'Too many unfinished uploads. Let some finish, or cancel them.'
					);
				}

				const photoId = newId();
				const position = await nextPhotoPosition(tx, photographerId, albumId, folderId);
				const row = {
					id: photoId,
					photographerId,
					albumId,
					folderId,
					position,
					filename: values.filename,
					// As sent; finish() records the type read from the file's bytes.
					mimeType: values.contentType ?? 'image/jpeg',
					hasPreview: values.hasPreview ?? true,
					width: values.width,
					height: values.height,
					originalBytes: values.originalBytes,
					...photoKeys(photographerId, albumId, photoId, values.filename),
					takenAt:
						values.takenAt && !values.metadataRemoved?.includes('dates')
							? new Date(values.takenAt)
							: null,
					metadataRemoved: values.metadataRemoved ?? null,
					uploadStatus: 'pending' as const
				};
				await tx.insert(photo).values(row);
				const upload = {
					photoId,
					photographerId,
					fingerprint: values.fingerprint,
					previewBytes: values.previewBytes,
					thumbBytes: values.thumbBytes,
					multipartId: null,
					partBytes: null,
					createdAt: ctx.now()
				};
				await tx.insert(photoUpload).values(upload);
				const [saved] = await tx.select().from(photo).where(eq(photo.id, photoId));
				return { photo: saved, upload, resumed: false };
			});
		},

		/** Records the storage multipart ID once storage has made one. */
		async setMultipart(photoId: string, multipartId: string, partBytes: number) {
			await requirePending(db, photographerId, photoId);
			await db
				.update(photoUpload)
				.set({ multipartId, partBytes })
				.where(and(eq(photoUpload.photoId, photoId), owned(photoUpload, photographerId)));
		},

		/** An unfinished upload and its photo row. */
		get: (photoId: string) => requirePending(db, photographerId, photoId),

		/** The album's unfinished uploads, oldest first. */
		async listPending(albumId: string) {
			await requireAlbum(db, photographerId, albumId);
			return db
				.select({ photo, upload: photoUpload })
				.from(photo)
				.innerJoin(photoUpload, eq(photoUpload.photoId, photo.id))
				.where(and(owned(photo, photographerId), eq(photo.albumId, albumId), pending))
				.orderBy(asc(photoUpload.createdAt));
		},

		/**
		 * Marks the photo ready (its files have been checked), with the original's type as read
		 * from its bytes, and makes it the cover if the album has none yet and it has a preview.
		 */
		async finish(photoId: string, mimeType: string) {
			const p = await db.transaction(async (tx) => {
				const { photo: row } = await requirePending(tx, photographerId, photoId);
				await tx
					.update(photo)
					.set({ uploadStatus: 'ready', mimeType })
					.where(and(eq(photo.id, photoId), owned(photo, photographerId)));
				await tx.delete(photoUpload).where(eq(photoUpload.photoId, photoId));
				return { ...row, mimeType };
			});
			if (!p.hasPreview) return { ...p, uploadStatus: 'ready' as const };
			// Outside the transaction: one conditional statement, so uploads finishing at the same
			// moment do not conflict over the album row. The first to finish becomes the cover.
			await db
				.update(album)
				.set({ coverPhotoId: photoId })
				.where(
					and(eq(album.id, p.albumId), owned(album, photographerId), isNull(album.coverPhotoId))
				);
			return { ...p, uploadStatus: 'ready' as const };
		},

		/** Removes an unfinished upload and queues its files (and multipart upload) for deletion. */
		cancel(photoId: string) {
			return db.transaction(async (tx) => {
				const { photo: p, upload } = await requirePending(tx, photographerId, photoId);
				await tx.delete(photo).where(and(eq(photo.id, photoId), owned(photo, photographerId)));
				await queueDeletions(tx, ctx.now(), [
					{ key: p.originalKey, multipartId: upload.multipartId },
					{ key: p.previewKey },
					{ key: p.thumbKey }
				]);
				return {
					keys: [p.originalKey, p.previewKey, p.thumbKey],
					multipart: upload.multipartId
						? { key: p.originalKey, multipartId: upload.multipartId }
						: null
				};
			});
		}
	};
}

import {
	displaySize,
	NotJpegError,
	readJpeg,
	TruncatedJpegError,
	type JpegInfo
} from '#lib/jpeg/read.ts';
import {
	ConflictError,
	PART_BYTES,
	partBytesFor,
	SINGLE_UPLOAD_MAX_BYTES,
	type PhotographerData,
	type StartPrintJpegInput,
	type StartUploadInput
} from './data/index.ts';
import { SHAPE_TOLERANCE } from '#lib/price-list.ts';
import { analyseMetadata } from '#lib/metadata/index.ts';
import { albumRemoves } from '#lib/metadata/kinds.ts';
import { cachedSource } from '#lib/metadata/source.ts';
import { TYPE_SNIFF_BYTES, typeFromBytes } from './file-type.ts';
import type { Storage } from './storage/create.ts';

// Upload flow (step 8). The browser sends the three files straight to storage with links
// issued here; this module starts uploads, hands out links, and checks the files before the
// photo goes live (CLAUDE.md rules 2 and 6: private storage, one API for web and apps).
// Any file may be uploaded (owner, 17 Dec 2026): the original goes up as image/jpeg when the
// browser has checked it is one, otherwise as application/octet-stream, and the server reads
// its real type when it arrives. Previews and thumbnails are always JPEGs, and are left out
// for a file the browser could not make a picture of.

const JPEG = 'image/jpeg';
/** Header bytes read from storage to check an original; more if the header is longer. */
const HEADER_READS = [256 * 1024, 4 * 1024 * 1024];
/** Most part links issued in one request. */
export const MAX_PART_LINKS = 100;

/** A file failed the checks; the upload has been removed. */
export class RejectedFileError extends Error {
	constructor(
		readonly reason: string,
		message: string
	) {
		super(message);
		this.name = 'RejectedFileError';
	}
}

/** Not all files have arrived yet; the client may finish sending and try again. */
export class IncompleteUploadError extends Error {
	constructor(readonly missing: string[]) {
		super(`Not uploaded yet: ${missing.join(', ')}`);
		this.name = 'IncompleteUploadError';
	}
}

type Pending = Awaited<ReturnType<PhotographerData['uploads']['get']>>;

/** Whether a print JPEG is the photo's shape, within the tolerance prints allow. */
export function sameShape(
	a: { width: number; height: number },
	b: { width: number; height: number }
) {
	if (!a.width || !a.height || !b.width || !b.height) return false;
	const ratio = a.width / a.height / (b.width / b.height);
	return Math.abs(ratio - 1) <= SHAPE_TOLERANCE;
}

/**
 * `deleteSoon` asks the deletion queue to run now rather than at its next minute; files are
 * queued by the data layer either way.
 */
export function uploadService(
	data: PhotographerData,
	storage: Storage,
	deleteSoon: () => void = () => undefined,
	/** Card payments are on: storing more than 1 GB needs a card (step 23). */
	cardRequired = false
) {
	/** Everything the client needs to send (or carry on sending) the files. */
	async function instructions({ photo, upload }: Pending, resumed: boolean) {
		const [preview, thumb] = photo.hasPreview
			? await Promise.all([
					storage.uploadLink(photo.previewKey, JPEG),
					storage.uploadLink(photo.thumbKey, JPEG)
				])
			: [null, null];
		const common = {
			photoId: photo.id,
			filename: photo.filename,
			originalBytes: photo.originalBytes,
			resumed,
			preview: preview && { url: preview, contentType: JPEG },
			thumb: thumb && { url: thumb, contentType: JPEG }
		};
		if (!upload.multipartId) {
			const url = await storage.uploadLink(photo.originalKey, photo.mimeType);
			return { ...common, original: { url, contentType: photo.mimeType } };
		}
		const partBytes = upload.partBytes ?? PART_BYTES;
		const uploadedParts = (await storage.listParts(photo.originalKey, upload.multipartId)) ?? [];
		return {
			...common,
			original: {
				multipart: true as const,
				partBytes,
				partCount: Math.ceil(photo.originalBytes / partBytes),
				uploadedParts: uploadedParts.map((p) => p.partNumber)
			}
		};
	}

	async function ensureMultipart(pending: Pending): Promise<Pending> {
		const { photo, upload } = pending;
		if (photo.originalBytes <= SINGLE_UPLOAD_MAX_BYTES) return pending;
		if (upload.multipartId && (await storage.listParts(photo.originalKey, upload.multipartId))) {
			return pending;
		}
		// New, or storage has dropped the unfinished upload (it expires after a day): start over.
		const partBytes = partBytesFor(photo.originalBytes);
		const multipartId = await storage.startMultipart(photo.originalKey, photo.mimeType);
		await data.uploads.setMultipart(photo.id, multipartId, partBytes);
		return { photo, upload: { ...upload, multipartId, partBytes } };
	}

	async function readOriginalHeader(key: string): Promise<JpegInfo> {
		for (const bytes of HEADER_READS) {
			try {
				return readJpeg(await storage.readStart(key, bytes));
			} catch (error) {
				if (!(error instanceof TruncatedJpegError)) throw error;
			}
		}
		throw new NotJpegError('JPEG header is too long');
	}

	type Checked = { problem: { reason: string; message: string } } | { mimeType: string };
	const refuse = (reason: string, message: string): Checked => ({ problem: { reason, message } });

	/** Why the stored files are not acceptable, or the original's type if they are. */
	async function check({ photo, upload }: Pending, removesLocation: boolean): Promise<Checked> {
		const files = [
			{
				name: 'original',
				key: photo.originalKey,
				bytes: photo.originalBytes,
				type: photo.mimeType
			},
			...(photo.hasPreview
				? [
						{ name: 'preview', key: photo.previewKey, bytes: upload.previewBytes, type: JPEG },
						{ name: 'thumb', key: photo.thumbKey, bytes: upload.thumbBytes, type: JPEG }
					]
				: [])
		];
		const stored = await Promise.all(files.map((f) => storage.describe(f.key)));
		const missing = files.filter((_, i) => !stored[i]).map((f) => f.name);
		if (missing.length) throw new IncompleteUploadError(missing);

		for (const [i, f] of files.entries()) {
			const s = stored[i]!;
			if (s.bytes !== f.bytes)
				return refuse('wrong_size', `The ${f.name} is not the size declared.`);
			// Any other original: the link was signed for octet-stream, and storage may record
			// its own guess at the type (SeaweedFS does); its real type is read below.
			if (f.type === JPEG && s.contentType !== JPEG)
				return refuse('wrong_type', `The ${f.name} was not sent as ${f.type}.`);
		}
		if (photo.hasPreview) {
			try {
				for (const key of [photo.previewKey, photo.thumbKey])
					readJpeg(await storage.readStart(key, 64 * 1024));
			} catch (error) {
				if (!(error instanceof NotJpegError || error instanceof TruncatedJpegError)) throw error;
				return refuse('not_jpeg', 'The preview or thumbnail is not a JPEG.');
			}
		}

		const mimeType = await typeFromBytes(
			await storage.readStart(photo.originalKey, Math.min(TYPE_SNIFF_BYTES, photo.originalBytes))
		);
		if (mimeType !== JPEG && photo.mimeType === JPEG)
			return refuse('not_jpeg', `${photo.filename} was sent as a JPEG but is not one.`);

		if (mimeType === JPEG) {
			// A JPEG (however it was sent): it must read as one, at the size declared.
			let info: JpegInfo;
			try {
				info = await readOriginalHeader(photo.originalKey);
			} catch (error) {
				if (!(error instanceof NotJpegError)) throw error;
				return refuse('not_jpeg', `${photo.filename} is not a JPEG.`);
			}
			const shown = displaySize(info);
			if (photo.hasPreview && (shown.width !== photo.width || shown.height !== photo.height)) {
				return refuse('wrong_dimensions', 'The photo is not the size declared.');
			}
		}

		// Location (17 Dec 2026): the browser removes the album's choice of metadata; the
		// server checks location is gone, in every format it can be removed from. It reads only
		// the file's structure (a few small reads, even for a huge video), not JPEGs inside raw
		// files. Other kinds are the photographer's own choice and are not checked.
		if (removesLocation) {
			const key = photo.originalKey;
			const source = cachedSource(photo.originalBytes, (at, length) =>
				storage.readRange(key, at, length)
			);
			const found = await analyseMetadata(source, photo.filename, [], { embedded: false });
			if (found.removable.includes('location') && found.found.includes('location'))
				return refuse(
					'location_data',
					`${photo.filename} still has location data, and this album removes it.`
				);
		}
		return { mimeType };
	}

	return {
		/** Starts an upload, or picks up the unfinished one for the same file. */
		async start(albumId: string, input: StartUploadInput) {
			const { photo, upload, resumed } = await data.uploads.start(albumId, input, {
				cardRequired
			});
			try {
				return instructions(await ensureMultipart({ photo, upload }), resumed);
			} catch (error) {
				if (!resumed) await data.uploads.cancel(photo.id).catch(() => undefined);
				throw error;
			}
		},

		/** Links for parts of a large original. */
		async partLinks(photoId: string, partNumbers: number[]) {
			const { photo, upload } = await data.uploads.get(photoId);
			if (!upload.multipartId)
				throw new ConflictError('not_multipart', 'This upload is a single file.');
			const multipartId = upload.multipartId;
			const count = Math.ceil(photo.originalBytes / (upload.partBytes ?? PART_BYTES));
			const wanted = [...new Set(partNumbers)];
			if (wanted.some((n) => n > count)) {
				throw new ConflictError('no_such_part', `This upload has ${count} parts.`);
			}
			return Promise.all(
				wanted.map(async (partNumber) => ({
					partNumber,
					url: await storage.partLink(photo.originalKey, multipartId, partNumber)
				}))
			);
		},

		/**
		 * Finishes the upload: joins the parts, checks all three files, and makes the photo
		 * live. A bad file removes the upload (RejectedFileError).
		 */
		async complete(photoId: string) {
			const pending = await data.uploads.get(photoId);
			const { photo, upload } = pending;
			const album = await data.albums.get(photo.albumId);

			if (upload.multipartId) {
				const parts = await storage.listParts(photo.originalKey, upload.multipartId);
				const expected = Math.ceil(photo.originalBytes / (upload.partBytes ?? PART_BYTES));
				if (!parts) {
					// Already joined by an earlier attempt that failed after this step, or expired.
					if (!(await storage.describe(photo.originalKey)))
						throw new IncompleteUploadError(['original']);
				} else if (parts.length < expected) {
					throw new IncompleteUploadError(['original']);
				} else {
					await storage.completeMultipart(photo.originalKey, upload.multipartId, parts);
				}
			}

			const checked = await check(pending, albumRemoves(album).includes('location'));
			if ('problem' in checked) {
				await data.uploads.cancel(photoId);
				deleteSoon();
				throw new RejectedFileError(checked.problem.reason, checked.problem.message);
			}
			return data.uploads.finish(photoId, checked.mimeType);
		},

		/** Stops an upload and removes whatever arrived. */
		async cancel(photoId: string) {
			await data.uploads.cancel(photoId);
			deleteSoon();
		},

		/**
		 * Print JPEGs (18 Dec 2026). Starts one for a photo in this album: a link to send it to
		 * storage as image/jpeg. Replaces any unfinished one for the photo.
		 */
		async startPrintJpeg(albumId: string, photoId: string, input: StartPrintJpegInput) {
			await data.photos.get(albumId, photoId);
			const { upload } = await data.printJpegs.start(photoId, input, { cardRequired });
			return {
				photoId,
				bytes: upload.bytes,
				url: await storage.uploadLink(upload.key, JPEG),
				contentType: JPEG
			};
		},

		/**
		 * Checks the print JPEG arrived as declared, is a JPEG, and is the photo's shape (within
		 * the 1% prints allow), then makes it the photo's. A bad file removes the upload
		 * (RejectedFileError).
		 */
		async completePrintJpeg(albumId: string, photoId: string) {
			await data.photos.get(albumId, photoId);
			const { photo, upload } = await data.printJpegs.get(photoId);
			const stored = await storage.describe(upload.key);
			if (!stored) throw new IncompleteUploadError(['print']);
			type Result =
				| { problem: { reason: string; message: string } }
				| { size: { width: number; height: number } };
			const refused = (reason: string, message: string): Result => ({
				problem: { reason, message }
			});
			const problem = await (async (): Promise<Result> => {
				if (stored.bytes !== upload.bytes)
					return refused('wrong_size', 'The print JPEG is not the size declared.');
				if (stored.contentType !== JPEG)
					return refused('wrong_type', 'The print JPEG was not sent as image/jpeg.');
				let info: JpegInfo;
				try {
					info = await readOriginalHeader(upload.key);
				} catch (error) {
					if (!(error instanceof NotJpegError)) throw error;
					return refused('not_jpeg', 'The print file is not a JPEG.');
				}
				const shown = displaySize(info);
				if (!sameShape(shown, photo))
					return refused(
						'wrong_shape',
						`The print JPEG is ${shown.width} × ${shown.height}: it must be the same shape as ${photo.filename} (${photo.width} × ${photo.height}), so clients' crops fit.`
					);
				return { size: shown };
			})();
			if ('problem' in problem) {
				// Only the upload checked here: a newer one started meanwhile is left alone.
				await data.printJpegs.cancel(photoId, upload.key).catch((error: unknown) => {
					if (!(error instanceof ConflictError)) throw error;
				});
				deleteSoon();
				throw new RejectedFileError(problem.problem.reason, problem.problem.message);
			}
			const done = await data.printJpegs.finish(photoId, upload.key, problem.size);
			deleteSoon();
			return done;
		},

		/** Stops an unfinished print JPEG upload and removes whatever arrived. */
		async cancelPrintJpeg(albumId: string, photoId: string) {
			await data.photos.get(albumId, photoId);
			await data.printJpegs.cancel(photoId);
			deleteSoon();
		},

		/** Removes a photo's print JPEG. */
		async removePrintJpeg(albumId: string, photoId: string) {
			await data.photos.get(albumId, photoId);
			await data.printJpegs.remove(photoId);
			deleteSoon();
		},

		/** Deletes photos; their files are queued for deletion in the same transaction. */
		async deletePhotos(albumId: string, photoIds: string[]) {
			await data.photos.delete(albumId, photoIds);
			deleteSoon();
		}
	};
}

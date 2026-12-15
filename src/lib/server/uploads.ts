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
	SINGLE_UPLOAD_MAX_BYTES,
	type PhotographerData,
	type StartUploadInput
} from './data/index.ts';
import type { Storage } from './storage/create.ts';

// Upload flow (step 8). The browser sends the three files straight to storage with links
// issued here; this module starts uploads, hands out links, and checks the files before the
// photo goes live (CLAUDE.md rules 2 and 6: private storage, one API for web and apps).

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

export function uploadService(data: PhotographerData, storage: Storage) {
	/** Everything the client needs to send (or carry on sending) the files. */
	async function instructions({ photo, upload }: Pending, resumed: boolean) {
		const [preview, thumb] = await Promise.all([
			storage.uploadLink(photo.previewKey, JPEG),
			storage.uploadLink(photo.thumbKey, JPEG)
		]);
		const common = {
			photoId: photo.id,
			filename: photo.filename,
			originalBytes: photo.originalBytes,
			resumed,
			preview: { url: preview, contentType: JPEG },
			thumb: { url: thumb, contentType: JPEG }
		};
		if (!upload.multipartId) {
			return {
				...common,
				original: { url: await storage.uploadLink(photo.originalKey, JPEG), contentType: JPEG }
			};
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
		const multipartId = await storage.startMultipart(photo.originalKey, JPEG);
		await data.uploads.setMultipart(photo.id, multipartId, PART_BYTES);
		return { photo, upload: { ...upload, multipartId, partBytes: PART_BYTES } };
	}

	async function removeFiles(
		keys: string[],
		multipart: { key: string; multipartId: string } | null
	) {
		if (multipart) await storage.abortMultipart(multipart.key, multipart.multipartId);
		await storage.remove(keys);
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

	/** Why the stored files are not acceptable, or null if they are. */
	async function problems({ photo, upload }: Pending, keepLocation: boolean) {
		const files = [
			{ name: 'original', key: photo.originalKey, bytes: photo.originalBytes },
			{ name: 'preview', key: photo.previewKey, bytes: upload.previewBytes },
			{ name: 'thumb', key: photo.thumbKey, bytes: upload.thumbBytes }
		];
		const stored = await Promise.all(files.map((f) => storage.describe(f.key)));
		const missing = files.filter((_, i) => !stored[i]).map((f) => f.name);
		if (missing.length) throw new IncompleteUploadError(missing);

		for (const [i, f] of files.entries()) {
			const s = stored[i]!;
			if (s.bytes !== f.bytes) {
				return { reason: 'wrong_size', message: `The ${f.name} is not the size declared.` };
			}
			if (s.contentType !== JPEG) {
				return { reason: 'not_jpeg', message: `The ${f.name} was not sent as a JPEG.` };
			}
		}
		try {
			for (const key of [photo.previewKey, photo.thumbKey])
				readJpeg(await storage.readStart(key, 64 * 1024));
		} catch (error) {
			if (!(error instanceof NotJpegError || error instanceof TruncatedJpegError)) throw error;
			return { reason: 'not_jpeg', message: 'The preview or thumbnail is not a JPEG.' };
		}

		let info: JpegInfo;
		try {
			info = await readOriginalHeader(photo.originalKey);
		} catch (error) {
			if (!(error instanceof NotJpegError)) throw error;
			return { reason: 'not_jpeg', message: `${photo.filename} is not a JPEG.` };
		}
		const shown = displaySize(info);
		if (shown.width !== photo.width || shown.height !== photo.height) {
			return { reason: 'wrong_dimensions', message: 'The photo is not the size declared.' };
		}
		if (!keepLocation && (info.exifGps || info.xmpGps)) {
			return {
				reason: 'location_data',
				message: `${photo.filename} still has location data, and this album removes it.`
			};
		}
		return null;
	}

	return {
		/** Starts an upload, or picks up the unfinished one for the same file. */
		async start(albumId: string, input: StartUploadInput) {
			const { photo, upload, resumed } = await data.uploads.start(albumId, input);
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

			const problem = await problems(pending, album.keepLocation);
			if (problem) {
				const removed = await data.uploads.cancel(photoId);
				await removeFiles(removed.keys, removed.multipart);
				throw new RejectedFileError(problem.reason, problem.message);
			}
			return data.uploads.finish(photoId);
		},

		/** Stops an upload and removes whatever arrived. */
		async cancel(photoId: string) {
			const removed = await data.uploads.cancel(photoId);
			await removeFiles(removed.keys, removed.multipart);
		},

		/** Deletes photos and their files. */
		async deletePhotos(albumId: string, photoIds: string[]) {
			const keys = await data.photos.delete(albumId, photoIds);
			// The rows are gone; a failure here leaves files nobody can reach. Step 8b moves this
			// to a queue that retries.
			await storage.remove(keys).catch((error: unknown) => {
				console.error('Could not delete photo files', error);
			});
		}
	};
}

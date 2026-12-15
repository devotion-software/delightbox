import { displaySize, NotJpegError, readJpeg, TruncatedJpegError } from '#lib/jpeg/read.ts';
import { removeLocation } from '#lib/jpeg/strip.ts';

// Browser side of an upload (docs/SPEC.md "Architecture"): remove location data from the
// original, and make the preview and thumbnail, before anything leaves the computer.

export const PREVIEW_EDGE = 2560;
export const THUMB_EDGE = 800;
const QUALITY = 0.85;
const HEADER_READS = [1024 * 1024, 16 * 1024 * 1024];

export type Prepared = {
	filename: string;
	fingerprint: string;
	original: Blob;
	preview: Blob;
	thumb: Blob;
	width: number;
	height: number;
	takenAt: string | null;
};

export class UnsupportedFileError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'UnsupportedFileError';
	}
}

/** Same file dropped again (after a reload, say) gets the same fingerprint. */
export const fingerprintOf = (file: File) => `${file.size}-${file.lastModified}`;

/**
 * Reads the header (the metadata before the picture) and, unless the album keeps location,
 * returns the original with location data removed. Only the header is copied: the rest of the
 * file is passed through as a slice, so a 200 MB file is not held twice in memory.
 */
async function headerAndOriginal(file: File, keepLocation: boolean) {
	for (const length of HEADER_READS) {
		const head = new Uint8Array(await file.slice(0, length).arrayBuffer());
		try {
			const info = readJpeg(head);
			if (keepLocation) return { info, original: file as Blob };
			const { bytes, removed } = removeLocation(head);
			if (!removed) return { info, original: file as Blob };
			return {
				info,
				original: new Blob([bytes as Uint8Array<ArrayBuffer>, file.slice(head.length)], {
					type: 'image/jpeg'
				})
			};
		} catch (error) {
			if (error instanceof TruncatedJpegError && length < file.size) continue;
			if (error instanceof NotJpegError || error instanceof TruncatedJpegError) {
				throw new UnsupportedFileError(
					`${file.name} is not a JPEG. Only JPEG photos can be uploaded.`
				);
			}
			throw error;
		}
	}
	throw new UnsupportedFileError(`${file.name} has an unusually long header and cannot be read.`);
}

function scaled(width: number, height: number, edge: number) {
	const ratio = Math.min(1, edge / Math.max(width, height));
	return {
		width: Math.max(1, Math.round(width * ratio)),
		height: Math.max(1, Math.round(height * ratio))
	};
}

async function draw(source: CanvasImageSource, width: number, height: number) {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext('2d');
	if (!context) throw new Error('This browser cannot make previews');
	context.imageSmoothingEnabled = true;
	context.imageSmoothingQuality = 'high';
	context.drawImage(source, 0, 0, width, height);
	const blob = await new Promise<Blob | null>((resolve) =>
		canvas.toBlob(resolve, 'image/jpeg', QUALITY)
	);
	if (!blob) throw new Error('This browser cannot make previews');
	return { canvas, blob };
}

export async function prepare(file: File, keepLocation: boolean): Promise<Prepared> {
	const { info, original } = await headerAndOriginal(file, keepLocation);
	const shown = displaySize(info);

	let bitmap: ImageBitmap;
	try {
		// Turned the right way up from its EXIF orientation, as the gallery will show it.
		bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
	} catch {
		throw new UnsupportedFileError(`${file.name} could not be opened. It may be damaged.`);
	}
	try {
		const p = scaled(bitmap.width, bitmap.height, PREVIEW_EDGE);
		const preview = await draw(bitmap, p.width, p.height);
		// Thumbnail from the preview: two smaller steps look sharper than one big one.
		const t = scaled(p.width, p.height, THUMB_EDGE);
		const thumb = await draw(preview.canvas, t.width, t.height);
		return {
			filename: file.name,
			fingerprint: fingerprintOf(file),
			original,
			preview: preview.blob,
			thumb: thumb.blob,
			width: shown.width,
			height: shown.height,
			takenAt: info.takenAt ? `${info.takenAt}Z` : null
		};
	} finally {
		bitmap.close();
	}
}

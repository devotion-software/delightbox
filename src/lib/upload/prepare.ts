import { displaySize, NotJpegError, readJpeg, TruncatedJpegError } from '#lib/jpeg/read.ts';
import { removeLocation } from '#lib/jpeg/strip.ts';
import {
	extensionOf,
	isJpeg,
	isTiff,
	largestEmbeddedJpeg,
	orientationTransform,
	RAW_EXTENSIONS,
	rawOrientation,
	turnsSideways
} from './raw.ts';

// Browser side of an upload (docs/SPEC.md "Architecture"): make the preview and thumbnail,
// and for a JPEG remove location data unless the album keeps it, before anything leaves the
// computer. Any file may be uploaded (owner, 17 Dec 2026): anything that is not a JPEG goes
// up exactly as it is, with a preview where this browser can make one, and without one (a
// file tile in the gallery) where it cannot.

export const PREVIEW_EDGE = 2560;
export const THUMB_EDGE = 800;
const QUALITY = 0.85;
const HEADER_READS = [1024 * 1024, 16 * 1024 * 1024];
/** Files above this are not read into memory to make a preview (raw, TIFF, big images). */
const PICTURE_MAX_BYTES = 500 * 1024 * 1024;
/** Most pixels decoded from a TIFF in JavaScript (four bytes each). */
const TIFF_MAX_PIXELS = 150_000_000;
/** How long a video may take to give a frame before it is shown as a file tile instead. */
const VIDEO_TIMEOUT_MS = 15_000;

const VIDEO_EXTENSIONS = new Set(['mp4', 'm4v', 'mov', 'webm', 'mkv', 'ogv']);
const IMAGE_EXTENSIONS = new Set(['png', 'gif', 'webp', 'avif', 'heic', 'heif', 'bmp', 'ico']);

export type Prepared = {
	filename: string;
	fingerprint: string;
	original: Blob;
	/** image/jpeg for a JPEG checked here; application/octet-stream for any other file. */
	contentType: 'image/jpeg' | 'application/octet-stream';
	/** Null: no preview could be made here; the file shows as a tile. */
	preview: Blob | null;
	thumb: Blob | null;
	/** The picture's size as shown; 0 without a preview. */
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
 * file is passed through as a slice, so a large file is not held twice in memory.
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
				throw new UnsupportedFileError(`${file.name} looks like a JPEG but could not be read.`);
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

/** A picture to draw: its stored size, and the orientation to apply (1: as stored). */
type Picture = {
	source: CanvasImageSource;
	width: number;
	height: number;
	orientation: number;
	close: () => void;
};

/** The picture's size as shown, after its orientation. */
const shownSize = (p: Picture) =>
	turnsSideways(p.orientation)
		? { width: p.height, height: p.width }
		: { width: p.width, height: p.height };

async function toJpeg(canvas: HTMLCanvasElement) {
	const blob = await new Promise<Blob | null>((resolve) =>
		canvas.toBlob(resolve, 'image/jpeg', QUALITY)
	);
	if (!blob) throw new Error('This browser cannot make previews');
	return blob;
}

/** Draws `source` (stored `orientation`) on a canvas `width` × `height` as shown. */
function draw(source: CanvasImageSource, width: number, height: number, orientation = 1) {
	const canvas = document.createElement('canvas');
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext('2d');
	if (!context) throw new Error('This browser cannot make previews');
	context.imageSmoothingEnabled = true;
	context.imageSmoothingQuality = 'high';
	context.setTransform(...orientationTransform(orientation, width, height));
	const sideways = turnsSideways(orientation);
	context.drawImage(source, 0, 0, sideways ? height : width, sideways ? width : height);
	return canvas;
}

/** The preview and thumbnail of a picture, as JPEGs. */
async function previews(picture: Picture) {
	const shown = shownSize(picture);
	const p = scaled(shown.width, shown.height, PREVIEW_EDGE);
	const preview = draw(picture.source, p.width, p.height, picture.orientation);
	// Thumbnail from the preview: two smaller steps look sharper than one big one.
	const t = scaled(p.width, p.height, THUMB_EDGE);
	const thumb = draw(preview, t.width, t.height);
	return { preview: await toJpeg(preview), thumb: await toJpeg(thumb), ...shown };
}

const fromBitmap = (bitmap: ImageBitmap, orientation = 1): Picture => ({
	source: bitmap,
	width: bitmap.width,
	height: bitmap.height,
	orientation,
	close: () => bitmap.close()
});

/** Any image this browser decodes itself (PNG, WebP, AVIF; HEIC and TIFF in Safari). */
async function decodedByBrowser(file: Blob): Promise<Picture | null> {
	try {
		return fromBitmap(await createImageBitmap(file, { imageOrientation: 'from-image' }));
	} catch {
		return null;
	}
}

/** A camera raw file's preview: the largest JPEG inside it, turned as the camera recorded. */
async function fromRaw(file: File): Promise<Picture | null> {
	const bytes = new Uint8Array(await file.arrayBuffer());
	const found = largestEmbeddedJpeg(bytes);
	if (!found) return null;
	const jpeg = new Blob([bytes.subarray(found.start, found.end)], { type: 'image/jpeg' });
	const orientation = rawOrientation(bytes.subarray(0, 256 * 1024));
	try {
		// The camera file's own orientation when it has one; else the JPEG's (Fujifilm).
		const bitmap = await createImageBitmap(jpeg, {
			imageOrientation: orientation ? 'none' : 'from-image'
		});
		return fromBitmap(bitmap, orientation ?? 1);
	} catch {
		return null;
	}
}

/** A TIFF this browser cannot decode itself, decoded in JavaScript (loaded only if needed). */
async function fromTiff(file: File): Promise<Picture | null> {
	try {
		const UTIF = (await import('utif2')).default;
		const buffer = await file.arrayBuffer();
		const pages = UTIF.decode(buffer);
		// The largest page: TIFFs may hold thumbnails beside the picture.
		const area = (ifd: (typeof pages)[number]) =>
			Number((ifd.t256 as number[] | undefined)?.[0] ?? 0) *
			Number((ifd.t257 as number[] | undefined)?.[0] ?? 0);
		const page = pages.reduce((a, b) => (area(b) > area(a) ? b : a), pages[0]);
		if (!page || area(page) === 0 || area(page) > TIFF_MAX_PIXELS) return null;
		UTIF.decodeImage(buffer, page);
		const rgba = UTIF.toRGBA8(page);
		const image = new ImageData(new Uint8ClampedArray(rgba), page.width, page.height);
		const orientation = Number((page.t274 as number[] | undefined)?.[0] ?? 1);
		return fromBitmap(
			await createImageBitmap(image),
			orientation >= 1 && orientation <= 8 ? orientation : 1
		);
	} catch {
		return null;
	}
}

/** A frame of a video this browser can play, a second in (or a tenth of the way if shorter). */
async function fromVideo(file: File): Promise<Picture | null> {
	const url = URL.createObjectURL(file);
	const video = document.createElement('video');
	video.muted = true;
	video.playsInline = true;
	video.preload = 'auto';
	const happened = (event: string) =>
		new Promise<boolean>((resolve) => {
			const timer = setTimeout(() => resolve(false), VIDEO_TIMEOUT_MS);
			video.addEventListener(event, () => (clearTimeout(timer), resolve(true)), { once: true });
			video.addEventListener('error', () => (clearTimeout(timer), resolve(false)), {
				once: true
			});
		});
	try {
		const loaded = happened('loadeddata');
		video.src = url;
		if (!(await loaded) || !video.videoWidth) return null;
		const seeked = happened('seeked');
		video.currentTime = Math.min(1, (video.duration || 0) / 10);
		if (!(await seeked)) return null;
		return fromBitmap(await createImageBitmap(video));
	} catch {
		return null;
	} finally {
		video.removeAttribute('src');
		video.load();
		URL.revokeObjectURL(url);
	}
}

/** The best picture this browser can make of a file that is not a JPEG, or null. */
async function pictureOf(file: File, head: Uint8Array): Promise<Picture | null> {
	const ext = extensionOf(file.name);
	if (file.type.startsWith('video/') || VIDEO_EXTENSIONS.has(ext)) return fromVideo(file);
	if (file.size > PICTURE_MAX_BYTES) return null;
	if (RAW_EXTENSIONS.has(ext)) return fromRaw(file);
	if (isTiff(head)) return (await decodedByBrowser(file)) ?? fromTiff(file);
	if (file.type.startsWith('image/') || IMAGE_EXTENSIONS.has(ext)) return decodedByBrowser(file);
	return null;
}

/** A JPEG, as before: location removed unless the album keeps it, checked, and previewed. */
async function prepareJpeg(file: File, keepLocation: boolean): Promise<Prepared> {
	const { info, original } = await headerAndOriginal(file, keepLocation);
	const shown = displaySize(info);
	const picture = await decodedByBrowser(file);
	if (!picture)
		throw new UnsupportedFileError(`${file.name} could not be opened. It may be damaged.`);
	try {
		const made = await previews(picture);
		return {
			filename: file.name,
			fingerprint: fingerprintOf(file),
			original,
			contentType: 'image/jpeg',
			preview: made.preview,
			thumb: made.thumb,
			width: shown.width,
			height: shown.height,
			takenAt: info.takenAt ? `${info.takenAt}Z` : null
		};
	} finally {
		picture.close();
	}
}

export async function prepare(file: File, keepLocation: boolean): Promise<Prepared> {
	const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
	if (isJpeg(head)) return prepareJpeg(file, keepLocation);

	const asIs = {
		filename: file.name,
		fingerprint: fingerprintOf(file),
		original: file,
		contentType: 'application/octet-stream' as const,
		takenAt: null
	};
	const picture = await pictureOf(file, head).catch(() => null);
	if (!picture) return { ...asIs, preview: null, thumb: null, width: 0, height: 0 };
	try {
		const made = await previews(picture);
		return { ...asIs, ...made };
	} catch {
		return { ...asIs, preview: null, thumb: null, width: 0, height: 0 };
	} finally {
		picture.close();
	}
}

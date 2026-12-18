import { displaySize, NotJpegError, readJpeg, TruncatedJpegError } from '#lib/jpeg/read.ts';
import { applyToBlob } from '#lib/metadata/edits.ts';
import { analyseMetadata, type MetadataResult } from '#lib/metadata/index.ts';
import { isHeic } from '#lib/heic/heif.ts';
import { describeKinds, type MetadataKind } from '#lib/metadata/kinds.ts';
import { decodeHeic, NoDecoderError } from './heic.ts';
import { blobSource } from '#lib/metadata/source.ts';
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
// and remove the metadata the album's choice says, before anything leaves the computer. Any
// file may be uploaded (owner, 17 Dec 2026), with a preview where this browser can make one,
// and without one (a file tile in the gallery) where it cannot. Only metadata is changed:
// the picture or video itself is never re-saved (src/lib/metadata).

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
	/** The kinds of metadata removed. */
	metadataRemoved: MetadataKind[];
	/** For the photographer when the choice could not all be applied to this file; else null. */
	metadataNote: string | null;
	/** For the photographer when a photo got no preview and another browser could make one. */
	previewNote: string | null;
};

/** Said when a HEIC photo gets no preview because this computer cannot decode it. */
export const HEIC_NO_DECODER_NOTE =
	'No preview: this browser cannot read HEIC photos on this computer. Upload it from Safari, or a computer that can play HEVC video, to give it one.';

export class UnsupportedFileError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'UnsupportedFileError';
	}
}

/** Same file dropped again (after a reload, say) gets the same fingerprint. */
export const fingerprintOf = (file: File) => `${file.size}-${file.lastModified}`;

/** Reads a JPEG's header (the metadata before the picture): its size and when it was taken. */
async function jpegInfo(file: File) {
	for (const length of HEADER_READS) {
		const head = new Uint8Array(await file.slice(0, length).arrayBuffer());
		try {
			return readJpeg(head);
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

/** What the photographer should know when the album's choice could not all be applied. */
function noteFor(result: MetadataResult, remove: readonly MetadataKind[]): string | null {
	if (remove.length === 0) return null;
	if (!result.format) return 'Metadata in this type of file cannot be changed: uploaded as it is.';
	const kept = remove.filter((k) => result.found.includes(k) && !result.removable.includes(k));
	if (kept.length === 0) return null;
	const why = result.removable.length === 1 ? 'videos' : 'raw files';
	return `${describeKinds(kept)} kept: they cannot be removed from ${why}.`;
}

/** The file with the chosen metadata removed, without copying the parts that stay. */
async function withoutMetadata(file: File, remove: readonly MetadataKind[], type: string) {
	if (remove.length === 0)
		return { original: file as Blob, removed: [] as MetadataKind[], note: null };
	const result = await analyseMetadata(blobSource(file), file.name, remove);
	return {
		original: applyToBlob(file, result.edits, type),
		removed: result.removed,
		note: noteFor(result, remove)
	};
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

/**
 * A HEIC photo decoded with the computer's own HEVC decoder (Chrome, Edge, Firefox), for
 * browsers that cannot open HEIC themselves. `noDecoder`: none here, so the uploader can say.
 */
async function fromHeic(file: File): Promise<Picture | 'noDecoder' | null> {
	try {
		const { canvas, orientation } = await decodeHeic(new Uint8Array(await file.arrayBuffer()));
		return {
			source: canvas,
			width: canvas.width,
			height: canvas.height,
			orientation,
			close: () => {
				canvas.width = 0;
				canvas.height = 0;
			}
		};
	} catch (error) {
		return error instanceof NoDecoderError ? 'noDecoder' : null;
	}
}

/** The best picture this browser can make of a file that is not a JPEG, or null. */
async function pictureOf(file: File, head: Uint8Array): Promise<Picture | null> {
	const ext = extensionOf(file.name);
	if (file.type.startsWith('video/') || VIDEO_EXTENSIONS.has(ext)) return fromVideo(file);
	if (file.size > PICTURE_MAX_BYTES) return null;
	if (RAW_EXTENSIONS.has(ext)) return fromRaw(file);
	if (isTiff(head)) return (await decodedByBrowser(file)) ?? fromTiff(file);
	if (isHeic(head)) {
		// Safari opens HEIC itself; elsewhere the computer's HEVC decoder may.
		const own = await decodedByBrowser(file);
		if (own) return own;
		const decoded = await fromHeic(file);
		if (decoded === 'noDecoder') throw new NoDecoderError();
		return decoded;
	}
	if (file.type.startsWith('image/') || IMAGE_EXTENSIONS.has(ext)) return decodedByBrowser(file);
	return null;
}

/** A JPEG: checked, its chosen metadata removed, and previewed. */
async function prepareJpeg(file: File, remove: readonly MetadataKind[]): Promise<Prepared> {
	const info = await jpegInfo(file);
	const { original, removed, note } = await withoutMetadata(file, remove, 'image/jpeg');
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
			takenAt: info.takenAt && !remove.includes('dates') ? `${info.takenAt}Z` : null,
			metadataRemoved: removed,
			metadataNote: note,
			previewNote: null
		};
	} finally {
		picture.close();
	}
}

/** `remove`: the kinds of metadata the album removes. */
export async function prepare(file: File, remove: readonly MetadataKind[]): Promise<Prepared> {
	const head = new Uint8Array(await file.slice(0, 64).arrayBuffer());
	if (isJpeg(head)) return prepareJpeg(file, remove);

	const { original, removed, note } = await withoutMetadata(
		file,
		remove,
		'application/octet-stream'
	);
	const asIs = {
		filename: file.name,
		fingerprint: fingerprintOf(file),
		original,
		contentType: 'application/octet-stream' as const,
		takenAt: null,
		metadataRemoved: removed,
		metadataNote: note,
		previewNote: null
	};
	// The preview comes from the file as chosen (metadata never changes the picture).
	const picture = await pictureOf(file, head).catch((error: unknown) =>
		error instanceof NoDecoderError ? ('noDecoder' as const) : null
	);
	if (picture === 'noDecoder')
		return {
			...asIs,
			previewNote: HEIC_NO_DECODER_NOTE,
			preview: null,
			thumb: null,
			width: 0,
			height: 0
		};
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

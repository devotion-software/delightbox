// Reading just enough of camera files to make a preview in the browser (any file may be
// uploaded, owner, 17 Dec 2026). Pure functions over bytes, so they are tested without a
// browser. Nothing here changes the file: the original is uploaded as it is.

/** Camera raw formats, by extension. Their previews come from the JPEG cameras embed. */
export const RAW_EXTENSIONS = new Set([
	'3fr',
	'arw',
	'cr2',
	'cr3',
	'crw',
	'dcr',
	'dng',
	'erf',
	'iiq',
	'k25',
	'kdc',
	'mef',
	'mos',
	'mrw',
	'nef',
	'nrw',
	'orf',
	'pef',
	'raf',
	'raw',
	'rw2',
	'rwl',
	'sr2',
	'srf',
	'srw',
	'x3f'
]);

export const extensionOf = (filename: string) =>
	/\.([a-z0-9]{1,8})$/i.exec(filename)?.[1].toLowerCase() ?? '';

export const isJpeg = (b: Uint8Array) =>
	b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

export const isTiff = (b: Uint8Array) =>
	b.length >= 4 &&
	((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a && b[3] === 0) ||
		(b[0] === 0x4d && b[1] === 0x4d && b[2] === 0 && b[3] === 0x2a));

export type EmbeddedJpeg = { start: number; end: number; width: number; height: number };

/** Frame markers of JPEGs a browser can decode: baseline, extended and progressive. */
const DECODABLE_FRAMES = new Set([0xc0, 0xc1, 0xc2]);
/** Other frame markers (lossless, arithmetic): raw sensor data, which browsers cannot decode. */
const OTHER_FRAMES = new Set([0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

/**
 * The JPEG starting at `start`, if it is one a browser can decode: its size from its frame
 * header, and where it ends (after its end marker). Null if it is not, or is cut short.
 */
export function jpegAt(b: Uint8Array, start: number): EmbeddedJpeg | null {
	if (!(b[start] === 0xff && b[start + 1] === 0xd8 && b[start + 2] === 0xff)) return null;
	let at = start + 2;
	let size: { width: number; height: number } | null = null;
	for (let segments = 0; segments < 500 && at + 4 <= b.length; segments++) {
		if (b[at] !== 0xff) return null;
		const marker = b[at + 1];
		if (marker === 0xff) {
			at++; // fill byte
			continue;
		}
		const length = (b[at + 2] << 8) | b[at + 3];
		if (length < 2) return null;
		if (DECODABLE_FRAMES.has(marker)) {
			if (at + 9 > b.length) return null;
			size = { height: (b[at + 5] << 8) | b[at + 6], width: (b[at + 7] << 8) | b[at + 8] };
			if (!size.width || !size.height) return null;
		} else if (OTHER_FRAMES.has(marker)) {
			return null;
		} else if (marker === 0xda) {
			if (!size) return null;
			// Entropy-coded data: a 0xFF in it is followed by 0x00 or a restart marker, so the
			// first FF D9 after the scan header is this image's end.
			for (let i = at + 2 + length; i + 1 < b.length; i++) {
				if (b[i] === 0xff && b[i + 1] === 0xd9) return { start, end: i + 2, ...size };
			}
			return null;
		}
		at += 2 + length;
	}
	return null;
}

/**
 * The largest JPEG a browser can decode inside a camera file: the full-size preview most
 * cameras store beside the sensor data. Null if there is none at least `minEdge` on its
 * long side.
 */
export function largestEmbeddedJpeg(b: Uint8Array, minEdge = 640): EmbeddedJpeg | null {
	let best: EmbeddedJpeg | null = null;
	for (let i = 0; i + 2 < b.length; i++) {
		if (b[i] !== 0xff || b[i + 1] !== 0xd8 || b[i + 2] !== 0xff) continue;
		const found = jpegAt(b, i);
		if (!found) continue;
		if (!best || found.width * found.height > best.width * best.height) best = found;
		// Skip the image's data; thumbnails inside its header were already passed over.
		i = found.end - 1;
	}
	return best && Math.max(best.width, best.height) >= minEdge ? best : null;
}

/**
 * The orientation tag (1 to 8) of the first image in TIFF-structured bytes: TIFF itself and
 * most raw formats (also Olympus "IIRO" and Panasonic "IIU"). Null if it is not there.
 */
export function tiffOrientation(b: Uint8Array, base = 0): number | null {
	if (base + 8 > b.length) return null;
	const little = b[base] === 0x49 && b[base + 1] === 0x49;
	const big = b[base] === 0x4d && b[base + 1] === 0x4d;
	if (!little && !big) return null;
	const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
	const u16 = (at: number) => view.getUint16(base + at, little);
	const u32 = (at: number) => view.getUint32(base + at, little);
	const ifd = u32(4);
	if (base + ifd + 2 > b.length) return null;
	const count = u16(ifd);
	for (let n = 0; n < count; n++) {
		const entry = ifd + 2 + n * 12;
		if (base + entry + 12 > b.length) return null;
		if (u16(entry) === 0x0112) {
			const value = u16(entry + 8);
			return value >= 1 && value <= 8 ? value : null;
		}
	}
	return null;
}

/**
 * The orientation of a camera file, where it can be read cheaply from its first bytes: the
 * first image's TIFF tag, or the TIFF block of a Canon CR3 ("CMT1"). Null if unknown.
 */
export function rawOrientation(head: Uint8Array): number | null {
	if (head[0] === 0x49 || head[0] === 0x4d) {
		const found = tiffOrientation(head);
		if (found) return found;
	}
	// CR3 is an ISO media file; its CMT1 box holds a TIFF header and IFD0.
	for (let i = 0; i + 4 < Math.min(head.length, 256 * 1024); i++) {
		if (head[i] === 0x43 && head[i + 1] === 0x4d && head[i + 2] === 0x54 && head[i + 3] === 0x31)
			return tiffOrientation(head, i + 4);
	}
	return null;
}

/**
 * The canvas transform that draws a picture stored in `orientation` the right way up, on a
 * canvas `width` × `height` as shown (sides already swapped for orientations 5 to 8). The
 * picture is then drawn at 0,0 with its stored sides.
 */
export function orientationTransform(
	orientation: number,
	width: number,
	height: number
): [number, number, number, number, number, number] {
	switch (orientation) {
		case 2:
			return [-1, 0, 0, 1, width, 0];
		case 3:
			return [-1, 0, 0, -1, width, height];
		case 4:
			return [1, 0, 0, -1, 0, height];
		case 5:
			return [0, 1, 1, 0, 0, 0];
		case 6:
			return [0, 1, -1, 0, width, 0];
		case 7:
			return [0, -1, -1, 0, width, height];
		case 8:
			return [0, -1, 1, 0, 0, height];
		default:
			return [1, 0, 0, 1, 0, 0];
	}
}

/** Whether an orientation turns the picture on its side. */
export const turnsSideways = (orientation: number) => orientation >= 5 && orientation <= 8;

// Reads the header of a JPEG: its size, orientation, when it was taken, and whether it carries
// location data. Runs in the browser (before upload) and on the server (checking an upload).
// Only the segments before the image data are read, so the first few hundred KB are enough.

export type Segment = {
	/** Second byte of the marker, e.g. 0xe1 for APP1. */
	marker: number;
	/** Offset of the 0xff marker byte. */
	start: number;
	/** Offset just past the segment. */
	end: number;
	/** Offset and length of the segment's data (after the 2-byte length). */
	dataStart: number;
};

export type JpegInfo = {
	width: number;
	height: number;
	/** EXIF orientation 1-8; 5-8 mean the picture is turned a quarter, so width and height swap. */
	orientation: number;
	/** EXIF DateTimeOriginal as written in the camera (no time zone), e.g. 2026-06-14T13:05:00. */
	takenAt: string | null;
	/** EXIF GPS block present. */
	exifGps: boolean;
	/** XMP packet with GPS coordinates present. */
	xmpGps: boolean;
	segments: Segment[];
};

export class NotJpegError extends Error {
	constructor(message = 'Not a JPEG file') {
		super(message);
		this.name = 'NotJpegError';
	}
}

/** The header ended before the image size was found: read more of the file. */
export class TruncatedJpegError extends Error {
	constructor() {
		super('JPEG header continues past the bytes read');
		this.name = 'TruncatedJpegError';
	}
}

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
const SOS = 0xda;
const APP1 = 0xe1;

const EXIF_ID = [0x45, 0x78, 0x69, 0x66, 0, 0]; // "Exif\0\0"
const XMP_ID = 'http://ns.adobe.com/xap/1.0/\0';
const XMP_EXT_ID = 'http://ns.adobe.com/xmp/extension/\0';
const XMP_GPS = /GPS(Latitude|Longitude|Altitude|DestLatitude|DestLongitude|Coordinates)/;

const TAG_ORIENTATION = 0x0112;
const TAG_EXIF_IFD = 0x8769;
export const TAG_GPS_IFD = 0x8825;
const TAG_DATE_ORIGINAL = 0x9003;

/** True if `bytes` at `at` starts with `prefix` (bytes or a latin-1 string). */
export function startsWith(bytes: Uint8Array, at: number, prefix: ArrayLike<number> | string) {
	const p = typeof prefix === 'string' ? [...prefix].map((c) => c.charCodeAt(0)) : prefix;
	if (at + p.length > bytes.length) return false;
	for (let i = 0; i < p.length; i++) if (bytes[at + i] !== p[i]) return false;
	return true;
}

export const isExif = (bytes: Uint8Array, s: Segment) =>
	s.marker === APP1 && startsWith(bytes, s.dataStart, EXIF_ID);
export const isXmp = (bytes: Uint8Array, s: Segment) =>
	s.marker === APP1 && startsWith(bytes, s.dataStart, XMP_ID);
export const isExtendedXmp = (bytes: Uint8Array, s: Segment) =>
	s.marker === APP1 && startsWith(bytes, s.dataStart, XMP_EXT_ID);

export function xmpHasGps(bytes: Uint8Array, s: Segment) {
	return XMP_GPS.test(new TextDecoder('latin1').decode(bytes.subarray(s.dataStart, s.end)));
}

/** The segments up to the start of the image data. */
export function readSegments(bytes: Uint8Array): { segments: Segment[]; sosAt: number } {
	if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new NotJpegError();
	const segments: Segment[] = [];
	let at = 2;
	for (;;) {
		if (at + 4 > bytes.length) throw new TruncatedJpegError();
		if (bytes[at] !== 0xff) throw new NotJpegError('Damaged JPEG header');
		let marker = bytes[at + 1];
		// Fill bytes (0xff 0xff ...) may pad between segments.
		while (marker === 0xff) {
			at++;
			if (at + 4 > bytes.length) throw new TruncatedJpegError();
			marker = bytes[at + 1];
		}
		if (
			marker === 0xd8 ||
			marker === 0xd9 ||
			(marker >= 0xd0 && marker <= 0xd7) ||
			marker === 0x01
		) {
			throw new NotJpegError('Damaged JPEG header');
		}
		const length = (bytes[at + 2] << 8) | bytes[at + 3];
		if (length < 2) throw new NotJpegError('Damaged JPEG header');
		const segment = { marker, start: at, end: at + 2 + length, dataStart: at + 4 };
		if (marker === SOS) return { segments, sosAt: at };
		if (segment.end > bytes.length) throw new TruncatedJpegError();
		segments.push(segment);
		at = segment.end;
	}
}

/** A view over a TIFF block (the body of EXIF), honouring its byte order. */
export class Tiff {
	readonly view: DataView;
	readonly little: boolean;
	constructor(
		bytes: Uint8Array,
		readonly start: number,
		readonly end: number
	) {
		this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		const order = this.u16raw(start);
		if (order === 0x4949) this.little = true;
		else if (order === 0x4d4d) this.little = false;
		else throw new NotJpegError('Damaged EXIF data');
		if (this.u16(2) !== 42) throw new NotJpegError('Damaged EXIF data');
	}
	private u16raw(at: number) {
		return this.view.getUint16(at, false);
	}
	private check(offset: number, size: number) {
		if (offset < 0 || this.start + offset + size > this.end)
			throw new NotJpegError('Damaged EXIF data');
	}
	u16(offset: number) {
		this.check(offset, 2);
		return this.view.getUint16(this.start + offset, this.little);
	}
	u32(offset: number) {
		this.check(offset, 4);
		return this.view.getUint32(this.start + offset, this.little);
	}
	get firstIfd() {
		return this.u32(4);
	}
	/** Entries of the IFD at `offset` (relative to the TIFF start). */
	entries(offset: number) {
		const count = this.u16(offset);
		this.check(offset + 2, count * 12 + 4);
		return Array.from({ length: count }, (_, i) => {
			const at = offset + 2 + i * 12;
			return { at, tag: this.u16(at), type: this.u16(at + 2), count: this.u32(at + 4) };
		});
	}
	/** Bytes taken by an entry's value: types 1,2,7 = 1 byte, 3 = 2, 4,9 = 4, 5,10 = 8. */
	static valueSize(type: number, count: number) {
		const unit = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 }[type] ?? 1;
		return unit * count;
	}
	ascii(entry: { at: number; type: number; count: number }) {
		const size = Tiff.valueSize(entry.type, entry.count);
		const at = size <= 4 ? entry.at + 8 : this.u32(entry.at + 8);
		this.check(at, size);
		let text = '';
		for (let i = 0; i < size; i++) {
			const c = this.view.getUint8(this.start + at + i);
			if (c === 0) break;
			text += String.fromCharCode(c);
		}
		return text;
	}
}

function readExif(bytes: Uint8Array, s: Segment) {
	const tiff = new Tiff(bytes, s.dataStart + EXIF_ID.length, s.end);
	const ifd0 = tiff.entries(tiff.firstIfd);
	let orientation = 1;
	let takenAt: string | null = null;
	let gps = false;
	for (const e of ifd0) {
		if (e.tag === TAG_ORIENTATION) orientation = tiff.u16(e.at + 8);
		if (e.tag === TAG_GPS_IFD) gps = tiff.entries(tiff.u32(e.at + 8)).length > 0;
		if (e.tag === TAG_EXIF_IFD) {
			const date = tiff.entries(tiff.u32(e.at + 8)).find((x) => x.tag === TAG_DATE_ORIGINAL);
			const m = date && /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(tiff.ascii(date));
			if (m && m[1] !== '0000') takenAt = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}`;
		}
	}
	return { orientation: orientation >= 1 && orientation <= 8 ? orientation : 1, takenAt, gps };
}

/**
 * Reads the header. Throws NotJpegError for anything that is not a JPEG, and
 * TruncatedJpegError if `bytes` ends before the image size.
 */
export function readJpeg(bytes: Uint8Array): JpegInfo {
	const { segments } = readSegments(bytes);
	const info: JpegInfo = {
		width: 0,
		height: 0,
		orientation: 1,
		takenAt: null,
		exifGps: false,
		xmpGps: false,
		segments
	};
	let exifSeen = false;
	for (const s of segments) {
		if (SOF.has(s.marker) && !info.width) {
			if (s.end - s.dataStart < 5) throw new NotJpegError('Damaged JPEG header');
			info.height = (bytes[s.dataStart + 1] << 8) | bytes[s.dataStart + 2];
			info.width = (bytes[s.dataStart + 3] << 8) | bytes[s.dataStart + 4];
		} else if (isExif(bytes, s)) {
			const exif = readExif(bytes, s);
			info.exifGps ||= exif.gps;
			if (!exifSeen) Object.assign(info, { orientation: exif.orientation, takenAt: exif.takenAt });
			exifSeen = true;
		} else if ((isXmp(bytes, s) || isExtendedXmp(bytes, s)) && xmpHasGps(bytes, s)) {
			info.xmpGps = true;
		}
	}
	if (!info.width || !info.height) throw new NotJpegError('JPEG has no image size');
	return info;
}

/** Width and height as the photo is shown, after turning it the way EXIF says. */
export function displaySize(info: Pick<JpegInfo, 'width' | 'height' | 'orientation'>) {
	return info.orientation >= 5
		? { width: info.height, height: info.width }
		: { width: info.width, height: info.height };
}

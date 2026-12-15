// Builds small JPEG headers for tests: an EXIF block (orientation, date taken, optional GPS,
// optional thumbnail IFD with GPS too), optional XMP, a size, then a stub of image data.
// The image data is not decodable; the e2e tests use real pictures made by the browser.

type Options = {
	width?: number;
	height?: number;
	orientation?: number;
	takenAt?: string; // "2026:06:14 13:05:00"
	exifGps?: boolean;
	gpsInThumbnailIfd?: boolean;
	xmp?: 'none' | 'plain' | 'gps';
	extendedXmp?: boolean;
	little?: boolean;
	exif?: boolean;
};

class Writer {
	bytes: number[] = [];
	constructor(private little: boolean) {}
	u8(...v: number[]) {
		this.bytes.push(...v);
	}
	u16(v: number) {
		if (this.little) this.u8(v & 0xff, v >> 8);
		else this.u8(v >> 8, v & 0xff);
	}
	u32(v: number) {
		const b = [(v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff];
		this.u8(...(this.little ? b.reverse() : b));
	}
	at(offset: number) {
		while (this.bytes.length < offset) this.bytes.push(0);
	}
}

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
export const GPS_MARK = [0x47, 0x50, 0x53, 0x21, 0x51, 0x2a]; // distinctive latitude bytes

function tiff(o: Required<Options>) {
	const w = new Writer(o.little);
	w.u8(...ascii(o.little ? 'II' : 'MM'));
	w.u16(42);
	w.u32(8);
	// Layout (offsets from TIFF start): IFD0 at 8, Exif IFD at 100, GPS IFD at 160,
	// IFD1 at 240, values at 300+.
	const ifd0: [number, number, number, number][] = [
		[0x0112, 3, 1, o.orientation << (o.little ? 0 : 16)]
	];
	ifd0.push([0x8769, 4, 1, 100]);
	if (o.exifGps) ifd0.push([0x8825, 4, 1, 160]);
	ifd0.push([0x8298, 2, 4, 0x41424300 >>> 0]); // Copyright "ABC" (kept)
	ifd0.sort((a, b) => a[0] - b[0]);
	w.u16(ifd0.length);
	for (const [tag, type, count, value] of ifd0) {
		w.u16(tag);
		w.u16(type);
		w.u32(count);
		if (type === 3 && o.little) {
			w.u16(value);
			w.u16(0);
		} else if (type === 3) {
			w.u16(value >>> 16);
			w.u16(0);
		} else if (type === 2) {
			w.u8(0x41, 0x42, 0x43, 0);
		} else w.u32(value);
	}
	w.u32(o.gpsInThumbnailIfd ? 240 : 0);

	w.at(100); // Exif IFD: DateTimeOriginal
	w.u16(1);
	w.u16(0x9003);
	w.u16(2);
	w.u32(20);
	w.u32(300);
	w.u32(0);

	if (!o.exifGps && !o.gpsInThumbnailIfd) {
		w.at(300);
		w.u8(...ascii(o.takenAt), 0);
		return w.bytes;
	}

	w.at(160); // GPS IFD: LatitudeRef "N", Latitude (3 rationals at 330)
	w.u16(2);
	w.u16(0x0001);
	w.u16(2);
	w.u32(2);
	w.u8(0x4e, 0, 0, 0);
	w.u16(0x0002);
	w.u16(5);
	w.u32(3);
	w.u32(330);
	w.u32(0);

	w.at(240); // IFD1 with a GPS pointer of its own
	w.u16(1);
	w.u16(0x8825);
	w.u16(4);
	w.u32(1);
	w.u32(160);
	w.u32(0);

	w.at(300);
	w.u8(...ascii(o.takenAt), 0);
	w.at(330);
	w.u8(...GPS_MARK);
	for (let i = 0; i < 18; i++) w.u8(1);
	return w.bytes;
}

function segment(marker: number, data: number[]) {
	const length = data.length + 2;
	return [0xff, marker, length >> 8, length & 0xff, ...data];
}

export function testJpeg(options: Options = {}): Uint8Array {
	const o: Required<Options> = {
		width: 6000,
		height: 4000,
		orientation: 1,
		takenAt: '2026:06:14 13:05:00',
		exifGps: true,
		gpsInThumbnailIfd: false,
		xmp: 'none',
		extendedXmp: false,
		little: true,
		exif: true,
		...options
	};
	const parts: number[] = [0xff, 0xd8];
	if (o.exif) parts.push(...segment(0xe1, [...ascii('Exif'), 0, 0, ...tiff(o)]));
	if (o.xmp !== 'none') {
		const body =
			o.xmp === 'gps'
				? '<x:xmpmeta><rdf:Description exif:GPSLatitude="51,30.5N" exif:GPSLongitude="0,7.6W"/></x:xmpmeta>'
				: '<x:xmpmeta><rdf:Description dc:rights="ABC"/></x:xmpmeta>';
		parts.push(...segment(0xe1, [...ascii('http://ns.adobe.com/xap/1.0/'), 0, ...ascii(body)]));
	}
	if (o.extendedXmp) {
		parts.push(
			...segment(0xe1, [...ascii('http://ns.adobe.com/xmp/extension/'), 0, ...ascii('GPSLongi')])
		);
	}
	parts.push(
		...segment(
			0xdb,
			Array.from({ length: 65 }, () => 1)
		)
	); // quantisation table stub
	parts.push(
		...segment(0xc0, [
			8,
			o.height >> 8,
			o.height & 0xff,
			o.width >> 8,
			o.width & 0xff,
			1,
			1,
			0x11,
			0
		])
	);
	parts.push(...segment(0xda, [1, 1, 0, 0, 0x3f, 0]));
	parts.push(0x12, 0x34, 0x56, 0xff, 0xd9);
	return new Uint8Array(parts);
}

export function contains(bytes: Uint8Array, needle: number[] | string) {
	const n = typeof needle === 'string' ? ascii(needle) : needle;
	outer: for (let i = 0; i + n.length <= bytes.length; i++) {
		for (let j = 0; j < n.length; j++) if (bytes[i + j] !== n[j]) continue outer;
		return true;
	}
	return false;
}

/** Just the EXIF segment (marker included), to splice into a real JPEG after its first 2 bytes. */
export function exifSegment(options: Options = {}): Uint8Array {
	const full = testJpeg({ ...options, exif: true, xmp: 'none' });
	const length = (full[4] << 8) | full[5];
	return full.slice(2, 4 + length);
}

// Test files with metadata, for the metadata tests: TIFF structures built by hand (for TIFF,
// raw and CR3 files), and the boxes of HEIC-like and video files.

type Value = { type: 2 | 3 | 4 | 5 | 7; data: Uint8Array; count: number };

export const ascii = (s: string): Value => {
	const data = new TextEncoder().encode(`${s}\0`);
	return { type: 2, data, count: data.length };
};
export const short = (n: number): Value => {
	const data = new Uint8Array(2);
	new DataView(data.buffer).setUint16(0, n, true);
	return { type: 3, data, count: 1 };
};
export const rationals = (...pairs: [number, number][]): Value => {
	const data = new Uint8Array(pairs.length * 8);
	const v = new DataView(data.buffer);
	pairs.forEach(([a, b], i) => {
		v.setUint32(i * 8, a, true);
		v.setUint32(i * 8 + 4, b, true);
	});
	return { type: 5, data, count: pairs.length };
};

export type Ifd = Record<number, Value>;

/**
 * A little-endian TIFF block: IFD0 (with pointers to the EXIF and GPS IFDs if given), then the
 * picture data `image` (an 8×8 grey strip) so it is a real TIFF. `magic` 42 for TIFF.
 */
export function buildTiff(ifd0: Ifd, exif?: Ifd, gps?: Ifd, magic = 42) {
	const parts: Uint8Array[] = [];
	const header = new Uint8Array(8);
	const hv = new DataView(header.buffer);
	header.set([0x49, 0x49]);
	hv.setUint16(2, magic, true);
	hv.setUint32(4, 8, true);
	parts.push(header);
	let offset = 8;
	const image = new Uint8Array(64).fill(128);

	const tables: { ifd: Ifd; at: number }[] = [];
	const sizeOf = (ifd: Ifd) => 2 + Object.keys(ifd).length * 12 + 4;
	const main: Ifd = {
		0x0100: short(8),
		0x0101: short(8),
		0x0102: short(8),
		0x0103: short(1),
		0x0106: short(1),
		0x0115: short(1),
		0x0116: short(8),
		0x0117: { type: 4, data: u32le(64), count: 1 },
		0x0111: { type: 4, data: u32le(0), count: 1 }, // strip offset, set below
		...ifd0
	};
	if (exif) main[0x8769] = { type: 4, data: u32le(0), count: 1 };
	if (gps) main[0x8825] = { type: 4, data: u32le(0), count: 1 };
	const list = [main, exif, gps].filter((x): x is Ifd => !!x);
	for (const ifd of list) {
		tables.push({ ifd, at: offset });
		offset += sizeOf(ifd);
	}
	// Values that do not fit in four bytes, after the tables; then the image.
	const outOfLine: { at: number; data: Uint8Array }[] = [];
	const valueAt = new Map<Value, number>();
	for (const { ifd } of tables)
		for (const value of Object.values(ifd))
			if (value.data.length > 4) {
				valueAt.set(value, offset);
				outOfLine.push({ at: offset, data: value.data });
				offset += value.data.length + (value.data.length % 2);
			}
	const imageAt = offset;
	main[0x0111].data.set(u32le(imageAt));
	if (exif) main[0x8769].data.set(u32le(tables[1].at));
	if (gps) main[0x8825].data.set(u32le(tables[exif ? 2 : 1].at));

	for (const { ifd } of tables) {
		const tags = Object.keys(ifd)
			.map(Number)
			.sort((a, b) => a - b);
		const t = new Uint8Array(sizeOf(ifd));
		const v = new DataView(t.buffer);
		v.setUint16(0, tags.length, true);
		tags.forEach((tag, i) => {
			const value = ifd[tag];
			const at = 2 + i * 12;
			v.setUint16(at, tag, true);
			v.setUint16(at + 2, value.type, true);
			v.setUint32(at + 4, value.count, true);
			if (value.data.length > 4) v.setUint32(at + 8, valueAt.get(value)!, true);
			else t.set(value.data, at + 8);
		});
		parts.push(t);
	}
	for (const { data } of outOfLine) {
		parts.push(data);
		if (data.length % 2) parts.push(new Uint8Array(1));
	}
	parts.push(image);
	return concat(...parts);
}

export function u32le(n: number) {
	const b = new Uint8Array(4);
	new DataView(b.buffer).setUint32(0, n, true);
	return b;
}

export function concat(...parts: Uint8Array[]) {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
}

/** An ISO media box. `uuid` makes it a uuid box with that usertype (32 hex digits). */
export function box(type: string, body: Uint8Array, uuid?: string) {
	const typeBytes = new Uint8Array([...type].map((c) => c.charCodeAt(0)));
	const extra = uuid
		? Uint8Array.from(uuid.match(/../g)!.map((h) => parseInt(h, 16)))
		: new Uint8Array(0);
	const size = new Uint8Array(4);
	new DataView(size.buffer).setUint32(0, 8 + extra.length + body.length);
	return concat(size, uuid ? new TextEncoder().encode('uuid') : typeBytes, extra, body);
}

export const text = (s: string) => new TextEncoder().encode(s);

// HEIC pictures for browsers that cannot open them but have an HEVC decoder (Chrome, Edge and
// Firefox where the computer has one; file types step 4, owner 18 Dec 2026: device decoders
// only, nothing shipped). This part only reads the file's structure (ISO/IEC 23008-12, HEIF):
// the main picture, the HEVC tiles it is made of, where each tile's bytes are, the decoder
// settings, and how the picture is turned. Decoding is in src/lib/upload/heic.ts.

const text = (b: Uint8Array, at: number, n: number) =>
	String.fromCharCode(...b.subarray(at, at + n));
const u16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u32 = (b: Uint8Array, at: number) =>
	((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const uint = (b: Uint8Array, at: number, size: number) => {
	let v = 0;
	for (let i = 0; i < size; i++) v = v * 256 + b[at + i];
	return v;
};

export class HeifError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'HeifError';
	}
}

type Box = { type: string; start: number; body: number; end: number };

function boxes(b: Uint8Array, start: number, end: number): Box[] {
	const out: Box[] = [];
	for (let at = start; at + 8 <= end && out.length < 100_000;) {
		let size = u32(b, at);
		let header = 8;
		if (size === 1) {
			size = uint(b, at + 8, 8);
			header = 16;
		} else if (size === 0) size = end - at;
		if (size < header || at + size > end) break;
		out.push({ type: text(b, at + 4, 4), start: at, body: at + header, end: at + size });
		at += size;
	}
	return out;
}

/** One HEVC-coded tile: the item's bytes (length-prefixed NAL units) and its decoder settings. */
export type Tile = { data: Uint8Array; config: number };

export type HeicPicture = {
	/** The decoder settings, from each `hvcC`: the codec string, and the box's contents. */
	configs: { codec: string; description: Uint8Array; width: number; height: number }[];
	/** Tiles in row order: one for a plain picture, rows × columns for a grid. */
	tiles: Tile[];
	columns: number;
	rows: number;
	/** The picture's size before turning (a grid's tiles overhang it and are cut off). */
	width: number;
	height: number;
	/** How to turn it the right way up, as an EXIF orientation (1 to 8). */
	orientation: number;
};

/** Largest picture read: 200 megapixels (the biggest phone photos are about 50). */
const MAX_PIXELS = 200_000_000;
const MAX_TILES = 4096;
/** Tiles share their HEVC settings; a file with more than a few sets is not a real photo. */
const MAX_CONFIGS = 16;

/**
 * The codec string for an `hvcC` box's contents (ISO/IEC 14496-15, annex E), such as
 * "hvc1.1.6.L93.B0": profile, compatibility flags (bits reversed), tier and level, then the
 * constraint flags without trailing zero bytes.
 */
export function codecString(hvcC: Uint8Array): string {
	if (hvcC.length < 23) throw new HeifError('The HEVC settings are cut short');
	const space = ['', 'A', 'B', 'C'][hvcC[1] >> 6];
	const tier = (hvcC[1] >> 5) & 1 ? 'H' : 'L';
	const profile = hvcC[1] & 31;
	let flags = u32(hvcC, 2);
	let reversed = 0;
	for (let i = 0; i < 32; i++) {
		reversed = (reversed << 1) | (flags & 1);
		flags >>>= 1;
	}
	const constraints = Array.from(hvcC.subarray(6, 12));
	while (constraints.length && constraints[constraints.length - 1] === 0) constraints.pop();
	return [
		`hvc1.${space}${profile}`,
		(reversed >>> 0).toString(16).toUpperCase(),
		`${tier}${hvcC[12]}`,
		...constraints.map((c) => c.toString(16).toUpperCase().padStart(2, '0'))
	].join('.');
}

type Matrix = [number, number, number, number];
const times = (a: Matrix, b: Matrix): Matrix => [
	a[0] * b[0] + a[1] * b[2],
	a[0] * b[1] + a[1] * b[3],
	a[2] * b[0] + a[3] * b[2],
	a[2] * b[1] + a[3] * b[3]
];
/** EXIF orientations as matrices on screen coordinates (y down): stored to shown. */
const ORIENTATIONS: Matrix[] = [
	[1, 0, 0, 1],
	[-1, 0, 0, 1],
	[-1, 0, 0, -1],
	[1, 0, 0, -1],
	[0, 1, 1, 0],
	[0, -1, 1, 0],
	[0, -1, -1, 0],
	[0, 1, -1, 0]
];
/** `irot`: quarter turns anticlockwise. */
const ROTATIONS: Matrix[] = [
	[1, 0, 0, 1],
	[0, 1, -1, 0],
	[-1, 0, 0, -1],
	[0, -1, 1, 0]
];
/** `imir`: axis 0 is vertical (left and right swap), 1 horizontal (top and bottom swap). */
const MIRRORS: Matrix[] = [
	[-1, 0, 0, 1],
	[1, 0, 0, -1]
];

/** Reads the main picture of a HEIC file. Throws HeifError when it is not one this can show. */
export function readHeic(file: Uint8Array): HeicPicture {
	const top = boxes(file, 0, file.length);
	const ftyp = top.find((b) => b.type === 'ftyp');
	const meta = top.find((b) => b.type === 'meta');
	if (!ftyp || !meta) throw new HeifError('Not a HEIF file');
	const children = boxes(file, meta.body + 4, meta.end);
	const child = (type: string) => children.find((b) => b.type === type);

	const pitm = child('pitm');
	if (!pitm) throw new HeifError('No main picture');
	const primary = file[pitm.body] === 0 ? u16(file, pitm.body + 4) : u32(file, pitm.body + 4);

	// Item types.
	const types = new Map<number, string>();
	const iinf = child('iinf');
	if (!iinf) throw new HeifError('No item list');
	for (const infe of boxes(file, iinf.body + 4 + (file[iinf.body] === 0 ? 2 : 4), iinf.end)) {
		if (infe.type !== 'infe') continue;
		const version = file[infe.body];
		if (version < 2) continue;
		let at = infe.body + 4;
		const id = version === 2 ? u16(file, at) : u32(file, at);
		at += (version === 2 ? 2 : 4) + 2;
		types.set(id, text(file, at, 4));
	}

	// Where each item's bytes are: one or more extents, in the file or in `idat`.
	const iloc = child('iloc');
	const idat = child('idat');
	if (!iloc) throw new HeifError('No item locations');
	const locations = new Map<number, { from: number; length: number }[]>();
	{
		const b = file;
		const version = b[iloc.body];
		const offsetSize = b[iloc.body + 4] >> 4;
		const lengthSize = b[iloc.body + 4] & 15;
		const baseSize = b[iloc.body + 5] >> 4;
		const indexSize = version >= 1 ? b[iloc.body + 5] & 15 : 0;
		let at = iloc.body + 6;
		const count = version < 2 ? u16(b, at) : u32(b, at);
		at += version < 2 ? 2 : 4;
		for (let i = 0; i < count && at < iloc.end; i++) {
			const id = version < 2 ? u16(b, at) : u32(b, at);
			at += version < 2 ? 2 : 4;
			let construction = 0;
			if (version >= 1) {
				construction = u16(b, at) & 15;
				at += 2;
			}
			at += 2; // data reference index: always this file
			const base = uint(b, at, baseSize);
			at += baseSize;
			const extentCount = u16(b, at);
			at += 2;
			const origin = construction === 0 ? 0 : construction === 1 && idat ? idat.body : -1;
			// Every field must lie inside the box: a malformed one could otherwise ask for 65,535
			// extents from a few bytes.
			const extentBytes = indexSize + offsetSize + lengthSize;
			if (extentBytes === 0 || at + extentCount * extentBytes > iloc.end)
				throw new HeifError('The item locations are malformed');
			const extents: { from: number; length: number }[] = [];
			for (let e = 0; e < extentCount; e++) {
				at += indexSize;
				const offset = uint(b, at, offsetSize);
				at += offsetSize;
				const length = uint(b, at, lengthSize);
				at += lengthSize;
				const from = origin + base + offset;
				// Length 0 means "to the end of the file", which only makes sense for one extent.
				if (length === 0 && extentCount !== 1)
					throw new HeifError('The item locations are malformed');
				extents.push({ from, length: length || file.length - from });
			}
			if (origin >= 0) locations.set(id, extents);
		}
	}
	const bytesOf = (id: number) => {
		const extents = locations.get(id);
		if (!extents?.length) throw new HeifError(`Item ${id} has no data`);
		const total = extents.reduce((n, e) => n + e.length, 0);
		if (extents.some((e) => e.from < 0 || e.length < 0 || e.from + e.length > file.length))
			throw new HeifError('The file is cut short');
		// An item is never bigger than the file it is in.
		if (total > file.length) throw new HeifError('The item locations are malformed');
		if (extents.length === 1) return file.subarray(extents[0].from, extents[0].from + total);
		const out = new Uint8Array(total);
		let at = 0;
		for (const e of extents) {
			out.set(file.subarray(e.from, e.from + e.length), at);
			at += e.length;
		}
		return out;
	};

	// Item properties, and which belong to which item, in order.
	const iprp = child('iprp');
	const ipco = iprp && boxes(file, iprp.body, iprp.end).find((b) => b.type === 'ipco');
	const ipma = iprp && boxes(file, iprp.body, iprp.end).find((b) => b.type === 'ipma');
	if (!ipco || !ipma) throw new HeifError('No item properties');
	const properties = boxes(file, ipco.body, ipco.end);
	const propertiesOf = new Map<number, Box[]>();
	{
		const version = file[ipma.body];
		const wide = (file[ipma.body + 3] & 1) === 1;
		let at = ipma.body + 4;
		const count = u32(file, at);
		at += 4;
		for (let i = 0; i < count && at < ipma.end; i++) {
			const id = version < 1 ? u16(file, at) : u32(file, at);
			at += version < 1 ? 2 : 4;
			const n = file[at++];
			const list: Box[] = [];
			for (let j = 0; j < n; j++) {
				const index = wide ? u16(file, at) & 0x7fff : file[at] & 0x7f;
				at += wide ? 2 : 1;
				if (index > 0 && properties[index - 1]) list.push(properties[index - 1]);
			}
			propertiesOf.set(id, list);
		}
	}
	const property = (id: number, type: string) => propertiesOf.get(id)?.find((p) => p.type === type);

	// Grid tiles, from the `dimg` references.
	const tilesOf = new Map<number, number[]>();
	const iref = child('iref');
	if (iref) {
		const wide = file[iref.body] !== 0;
		for (const ref of boxes(file, iref.body + 4, iref.end)) {
			if (ref.type !== 'dimg') continue;
			let at = ref.body;
			const id = wide ? u32(file, at) : u16(file, at);
			at += wide ? 4 : 2;
			const count = u16(file, at);
			at += 2;
			const to: number[] = [];
			for (let i = 0; i < count; i++, at += wide ? 4 : 2)
				to.push(wide ? u32(file, at) : u16(file, at));
			tilesOf.set(id, to);
		}
	}

	const configs: HeicPicture['configs'] = [];
	const configIndex = new Map<number, number>();
	const tileOf = (id: number): Tile => {
		if (types.get(id) !== 'hvc1') throw new HeifError(`Not an HEVC picture (${types.get(id)})`);
		const hvcC = property(id, 'hvcC');
		const ispe = property(id, 'ispe');
		if (!hvcC || !ispe) throw new HeifError('A tile has no HEVC settings or size');
		let config = configIndex.get(hvcC.start);
		if (config === undefined) {
			if (configs.length >= MAX_CONFIGS) throw new HeifError('Too many HEVC settings');
			const description = file.slice(hvcC.body, hvcC.end);
			config = configs.length;
			configs.push({
				codec: codecString(description),
				description,
				width: u32(file, ispe.body + 4),
				height: u32(file, ispe.body + 8)
			});
			configIndex.set(hvcC.start, config);
		}
		return { data: bytesOf(id), config };
	};

	let picture: Omit<HeicPicture, 'orientation'>;
	const type = types.get(primary);
	if (type === 'hvc1') {
		const tile = tileOf(primary);
		const { width, height } = configs[tile.config];
		picture = { configs, tiles: [tile], columns: 1, rows: 1, width, height };
	} else if (type === 'grid') {
		const grid = bytesOf(primary);
		const rows = grid[2] + 1;
		const columns = grid[3] + 1;
		const wide = (grid[1] & 1) === 1;
		const width = wide ? u32(grid, 4) : u16(grid, 4);
		const height = wide ? u32(grid, wide ? 8 : 6) : u16(grid, 6);
		const ids = tilesOf.get(primary) ?? [];
		if (ids.length !== rows * columns) throw new HeifError('The grid is missing tiles');
		if (ids.length > MAX_TILES) throw new HeifError('Too many tiles');
		const tiles = ids.map(tileOf);
		const tile = configs[tiles[0].config];
		if (tile.width * columns < width || tile.height * rows < height)
			throw new HeifError('The tiles do not cover the picture');
		picture = { configs, tiles, columns, rows, width, height };
	} else {
		throw new HeifError(`The main picture is not HEVC (${type ?? 'missing'})`);
	}
	if (!picture.width || !picture.height || picture.width * picture.height > MAX_PIXELS)
		throw new HeifError('The picture is too large');

	// Turning, in the order the properties are listed (HEIF applies them in that order).
	let turn: Matrix = [1, 0, 0, 1];
	for (const p of propertiesOf.get(primary) ?? []) {
		if (p.type === 'irot') turn = times(ROTATIONS[file[p.body] & 3], turn);
		else if (p.type === 'imir') turn = times(MIRRORS[file[p.body] & 1], turn);
	}
	const orientation = ORIENTATIONS.findIndex((m) => m.every((v, i) => v === turn[i])) + 1;
	return { ...picture, orientation: orientation || 1 };
}

/** Whether a file's first bytes say it is HEIC (HEVC in HEIF), not AVIF. */
export function isHeic(head: Uint8Array) {
	if (head.length < 12 || text(head, 4, 4) !== 'ftyp') return false;
	const size = Math.min(u32(head, 0), head.length);
	for (let at = 8; at + 4 <= size; at += at === 8 ? 8 : 4) {
		const brand = text(head, at, 4);
		if (['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx'].includes(brand)) return true;
	}
	return false;
}

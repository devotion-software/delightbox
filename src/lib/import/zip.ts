// Reading the zips photographers download from other platforms (owner, 18 Dec 2026), in the
// browser, without loading the zip into memory. Only the index at the end of the zip (the
// central directory) is read up front. Each file is then a slice of the zip: as it is, when
// stored uncompressed (most photo zips), or through the browser's own DecompressionStream.
// Handles zips over 4 GB (ZIP64). Password-protected zips are refused.
//
// Nothing here is trusted by the server: every file goes through the normal upload checks.

const EOCD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_EOCD = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_32 = 0xffffffff;
/** The end record is 22 bytes plus a comment of up to 65,535. */
const TAIL = 22 + 0xffff;

export class ZipError extends Error {
	readonly reason: 'not_a_zip' | 'encrypted' | 'damaged';
	constructor(reason: ZipError['reason'], message: string) {
		super(message);
		this.name = 'ZipError';
		this.reason = reason;
	}
}

export const ZIP_MESSAGES = {
	not_a_zip: "This isn't a zip file, or it isn't complete. Try downloading it again.",
	encrypted: 'This zip is password-protected. Download it again without a password.',
	damaged: 'This zip is damaged. Try downloading it again.'
} as const;

const fail = (reason: ZipError['reason']) => new ZipError(reason, ZIP_MESSAGES[reason]);

export type ZipEntry = {
	/** The path inside the zip, with forward slashes. */
	path: string;
	/** Size once unpacked, in bytes. */
	size: number;
	lastModified: number;
	/** Stored (0) and deflated (8) files can be read; others are listed, not read. */
	readable: boolean;
	/** The file's bytes. Stored files are a slice of the zip itself (no copy). */
	open: () => Promise<Blob>;
};

async function bytesOf(blob: Blob, start: number, end: number) {
	return new DataView(await blob.slice(start, end).arrayBuffer());
}

const u16 = (v: DataView, at: number) => v.getUint16(at, true);
const u32 = (v: DataView, at: number) => v.getUint32(at, true);
function u64(v: DataView, at: number) {
	const n = v.getBigUint64(at, true);
	if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw fail('damaged');
	return Number(n);
}

// Code page 437, for the upper half of names in zips that don't say they are UTF-8.
const CP437 =
	'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0';

function decodeName(bytes: Uint8Array, utf8Flag: boolean) {
	if (utf8Flag) return new TextDecoder().decode(bytes);
	// Many tools write UTF-8 without saying so; anything that isn't valid UTF-8 is CP437.
	try {
		return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
	} catch {
		return Array.from(bytes, (b) => (b < 128 ? String.fromCharCode(b) : CP437[b - 128])).join('');
	}
}

/** DOS date and time, in the local time of whoever made the zip. */
function dosTime(date: number, time: number) {
	const year = 1980 + (date >> 9);
	const month = ((date >> 5) & 0xf) - 1;
	const day = date & 0x1f;
	const d = new Date(year, month, day, time >> 11, (time >> 5) & 0x3f, (time & 0x1f) * 2);
	return Number.isNaN(d.getTime()) ? 0 : d.getTime();
}

/** Where the central directory is, and how many entries it has. */
async function directory(zip: Blob) {
	const start = Math.max(0, zip.size - TAIL);
	const tail = await bytesOf(zip, start, zip.size);
	let at = -1;
	for (let i = tail.byteLength - 22; i >= 0; i--) {
		if (u32(tail, i) === EOCD) {
			at = i;
			break;
		}
	}
	if (at < 0) throw fail('not_a_zip');
	let count = u16(tail, at + 10);
	let size = u32(tail, at + 12);
	let offset = u32(tail, at + 16);
	if (count === 0xffff || size === MAX_32 || offset === MAX_32) {
		// ZIP64: a locator just before the end record points at the 64-bit end record.
		const locatorAt = start + at - 20;
		if (locatorAt < 0) throw fail('damaged');
		const locator = await bytesOf(zip, locatorAt, locatorAt + 20);
		if (u32(locator, 0) !== ZIP64_LOCATOR) throw fail('damaged');
		const recordAt = u64(locator, 8);
		const record = await bytesOf(zip, recordAt, recordAt + 56);
		if (record.byteLength < 56 || u32(record, 0) !== ZIP64_EOCD) throw fail('damaged');
		count = u64(record, 32);
		size = u64(record, 40);
		offset = u64(record, 48);
	}
	if (offset + size > zip.size) throw fail('damaged');
	return { count, size, offset };
}

/**
 * The files in a zip (folders are left out), from its central directory. Reads at most the
 * last 64 KB and the directory itself, however large the zip.
 */
export async function readZip(zip: Blob): Promise<ZipEntry[]> {
	if (zip.size < 22) throw fail('not_a_zip');
	const dir = await directory(zip);
	const v = await bytesOf(zip, dir.offset, dir.offset + dir.size);
	const entries: ZipEntry[] = [];
	let at = 0;
	for (let n = 0; n < dir.count; n++) {
		if (at + 46 > v.byteLength || u32(v, at) !== CENTRAL) throw fail('damaged');
		const flags = u16(v, at + 8);
		const method = u16(v, at + 10);
		let compressed = u32(v, at + 20);
		let size = u32(v, at + 24);
		const nameLength = u16(v, at + 28);
		const extraLength = u16(v, at + 30);
		const commentLength = u16(v, at + 32);
		let localAt = u32(v, at + 42);
		const nameBytes = new Uint8Array(v.buffer, v.byteOffset + at + 46, nameLength);
		const path = decodeName(nameBytes, (flags & 0x800) !== 0).replace(/\\/g, '/');
		let lastModified = dosTime(u16(v, at + 14), u16(v, at + 12));

		// Extra fields: ZIP64 sizes and offset, and the Unix modified time when given.
		let e = at + 46 + nameLength;
		const extraEnd = e + extraLength;
		while (e + 4 <= extraEnd) {
			const id = u16(v, e);
			const length = u16(v, e + 2);
			let p = e + 4;
			if (id === 0x0001) {
				if (size === MAX_32) {
					size = u64(v, p);
					p += 8;
				}
				if (compressed === MAX_32) {
					compressed = u64(v, p);
					p += 8;
				}
				if (localAt === MAX_32) localAt = u64(v, p);
			} else if (id === 0x5455 && length >= 5 && v.getUint8(p) & 1) {
				lastModified = u32(v, p + 1) * 1000;
			}
			e += 4 + length;
		}
		at = extraEnd + commentLength;

		if (path.endsWith('/')) continue;
		if (flags & 0x1) throw fail('encrypted');
		if (localAt + 30 > zip.size || localAt + compressed > zip.size) throw fail('damaged');
		entries.push({
			path,
			size,
			lastModified,
			readable: method === 0 || method === 8,
			open: () => openEntry(zip, localAt, method, compressed, size)
		});
	}
	return entries;
}

async function openEntry(
	zip: Blob,
	localAt: number,
	method: number,
	compressed: number,
	size: number
): Promise<Blob> {
	const header = await bytesOf(zip, localAt, localAt + 30);
	if (u32(header, 0) !== LOCAL) throw fail('damaged');
	const start = localAt + 30 + u16(header, 26) + u16(header, 28);
	const data = zip.slice(start, start + compressed);
	if (data.size !== compressed) throw fail('damaged');
	if (method === 0) {
		if (compressed !== size) throw fail('damaged');
		return data;
	}
	if (method !== 8) throw fail('damaged');
	// Never unpack more than the zip says the file holds (a "zip bomb" stops here).
	let seen = 0;
	const limit = new TransformStream<Uint8Array, Uint8Array>({
		transform(chunk, controller) {
			seen += chunk.byteLength;
			if (seen > size) controller.error(fail('damaged'));
			else controller.enqueue(chunk);
		}
	});
	try {
		const out = await new Response(
			data.stream().pipeThrough(new DecompressionStream('deflate-raw')).pipeThrough(limit)
		).blob();
		if (out.size !== size) throw fail('damaged');
		return out;
	} catch (e) {
		throw e instanceof ZipError ? e : fail('damaged');
	}
}

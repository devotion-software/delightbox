import { crc32 } from 'node:zlib';

// Album zips (step 18), written as they stream. Files are stored, not compressed: JPEGs do not
// get smaller, and stored entries make the zip's exact size known before it starts. The bytes
// depend only on the entry list, so a dropped download can resume from any byte (an HTTP
// range), as long as every file's checksum (CRC-32) is known up front. Files without one go in
// with a "data descriptor" after their data, checksummed on the way through; such a zip can
// only be sent whole.
//
// ZIP64 is used only where needed: for positions past 4 GiB, more than 65,535 entries, and
// files of 4 GiB or more (originals go up to 100 GB). An entry's bytes do not depend on any
// other entry's size, so small files are written the same way in every zip.
// Format: PKWARE APPNOTE.TXT, sections 4.3 to 4.5.

export type ZipEntry = {
	/** Path inside the zip, with / between folders. */
	name: string;
	size: number;
	/** null: worked out while streaming (the zip then cannot resume). */
	crc32: number | null;
	modified: Date;
};

/** Reads `size` bytes of an entry from `start` (0 for the whole file). */
export type OpenEntry = (index: number, start: number) => Promise<ReadableStream<Uint8Array>>;

/** Where ZIP64 takes over. Lowered in tests so they need no gigabytes. */
export type ZipLimits = { u16: number; u32: number };
const LIMITS: ZipLimits = { u16: 0xffff, u32: 0xffffffff };

const LOCAL = 0x04034b50;
const DESCRIPTOR = 0x08074b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const END64 = 0x06064b50;
const LOCATOR64 = 0x07064b50;
/** Bit 3: checksum in a data descriptor. Bit 11: names are UTF-8. */
const FLAG_DESCRIPTOR = 0x0008;
const FLAG_UTF8 = 0x0800;
/** "Made by" Unix (3) so the name's slashes are read as folders everywhere; version 4.5. */
const MADE_BY = (3 << 8) | 45;
/** Regular file, rw-r--r--, in the high half of the external attributes (Unix). */
const FILE_MODE = (0o100644 << 16) >>> 0;

const encoder = new TextEncoder();

/** MS-DOS date and time (2-second steps, 1980 to 2107), from the UTC clock. */
export function dosDateTime(d: Date) {
	const year = Math.min(Math.max(d.getUTCFullYear(), 1980), 2107);
	if (year !== d.getUTCFullYear()) d = new Date(Date.UTC(year, year === 1980 ? 0 : 11, 1));
	return {
		time: (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | (d.getUTCSeconds() >> 1),
		date: ((year - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate()
	};
}

class Writer {
	readonly bytes: Uint8Array;
	readonly view: DataView;
	at = 0;
	constructor(size: number) {
		this.bytes = new Uint8Array(size);
		this.view = new DataView(this.bytes.buffer);
	}
	u16(v: number) {
		this.view.setUint16(this.at, v, true);
		this.at += 2;
	}
	u32(v: number) {
		this.view.setUint32(this.at, v >>> 0, true);
		this.at += 4;
	}
	u64(v: number) {
		this.view.setBigUint64(this.at, BigInt(v), true);
		this.at += 8;
	}
	raw(b: Uint8Array) {
		this.bytes.set(b, this.at);
		this.at += b.length;
	}
}

type Laid = ZipEntry & {
	nameBytes: Uint8Array;
	offset: number;
	dos: { time: number; date: number };
	/** Bytes from the start of the local header to the end of the data (and descriptor). */
	span: number;
	/** Offset needs ZIP64 in the central directory. */
	far: boolean;
	/** Sizes need ZIP64 (local header, descriptor and central directory). */
	big: boolean;
	/** Length of the local header, with its ZIP64 extra field if big. */
	headerLength: number;
};

/** A stretch of the zip: bytes made here, or one entry's file data. */
type Piece =
	| { start: number; length: number; kind: 'bytes'; make: () => Uint8Array }
	| { start: number; length: number; kind: 'file'; index: number };

export function createZip(entries: ZipEntry[], limits: ZipLimits = LIMITS) {
	let offset = 0;
	const laid: Laid[] = entries.map((e) => {
		const nameBytes = encoder.encode(e.name);
		if (nameBytes.length > 0xffff) throw new Error('Name too long');
		const big = e.size >= limits.u32;
		const headerLength = 30 + nameBytes.length + (big ? 20 : 0);
		const span = headerLength + e.size + (e.crc32 === null ? (big ? 24 : 16) : 0);
		const entry = {
			...e,
			nameBytes,
			offset,
			dos: dosDateTime(e.modified),
			span,
			far: offset >= limits.u32,
			big,
			headerLength
		};
		offset += span;
		return entry;
	});

	const centralStart = offset;
	/** Bytes of a central record's ZIP64 extra field: sizes if big, offset if far. */
	const extra64 = (e: Laid) => (e.big || e.far ? 4 + (e.big ? 16 : 0) + (e.far ? 8 : 0) : 0);
	const centralSize = laid.reduce((n, e) => n + 46 + e.nameBytes.length + extra64(e), 0);
	const zip64 =
		laid.length >= limits.u16 ||
		centralStart >= limits.u32 ||
		centralSize >= limits.u32 ||
		laid.some((e) => e.far || e.big);
	const endSize = 22 + (zip64 ? 56 + 20 : 0);
	const size = centralStart + centralSize + endSize;
	/** Whether every checksum is known, so any byte range can be made on its own. */
	const resumable = laid.every((e) => e.crc32 !== null);
	/** Checksums worked out while streaming. */
	const found: (number | null)[] = laid.map((e) => e.crc32);

	const crcOf = (i: number) => {
		const c = found[i];
		if (c === null) throw new Error(`Checksum of entry ${i} is not known yet`);
		return c;
	};

	function localHeader(e: Laid) {
		const w = new Writer(e.headerLength);
		const later = e.crc32 === null;
		w.u32(LOCAL);
		w.u16(e.big ? 45 : 20);
		w.u16(FLAG_UTF8 | (later ? FLAG_DESCRIPTOR : 0));
		w.u16(0); // stored
		w.u16(e.dos.time);
		w.u16(e.dos.date);
		w.u32(later ? 0 : e.crc32!);
		// Big: the sizes are in the ZIP64 extra field (APPNOTE 4.5.3), zero until the descriptor.
		w.u32(e.big ? 0xffffffff : later ? 0 : e.size);
		w.u32(e.big ? 0xffffffff : later ? 0 : e.size);
		w.u16(e.nameBytes.length);
		w.u16(e.big ? 20 : 0);
		w.raw(e.nameBytes);
		if (e.big) {
			w.u16(0x0001);
			w.u16(16);
			w.u64(later ? 0 : e.size);
			w.u64(later ? 0 : e.size);
		}
		return w.bytes;
	}

	function descriptor(i: number) {
		const e = laid[i];
		const w = new Writer(e.big ? 24 : 16);
		w.u32(DESCRIPTOR);
		w.u32(crcOf(i));
		// 8-byte sizes when the local header has a ZIP64 extra field (APPNOTE 4.3.9.2).
		if (e.big) {
			w.u64(e.size);
			w.u64(e.size);
		} else {
			w.u32(e.size);
			w.u32(e.size);
		}
		return w.bytes;
	}

	function central() {
		const w = new Writer(centralSize);
		for (const [i, e] of laid.entries()) {
			w.u32(CENTRAL);
			w.u16(MADE_BY);
			w.u16(e.far || e.big ? 45 : 20);
			w.u16(FLAG_UTF8 | (e.crc32 === null ? FLAG_DESCRIPTOR : 0));
			w.u16(0);
			w.u16(e.dos.time);
			w.u16(e.dos.date);
			w.u32(crcOf(i));
			w.u32(e.big ? 0xffffffff : e.size);
			w.u32(e.big ? 0xffffffff : e.size);
			w.u16(e.nameBytes.length);
			w.u16(extra64(e));
			w.u16(0); // comment
			w.u16(0); // disk
			w.u16(0); // internal attributes
			w.u32(FILE_MODE);
			w.u32(e.far ? 0xffffffff : e.offset);
			w.raw(e.nameBytes);
			if (e.big || e.far) {
				// ZIP64 extra: only the values that overflowed, in this order (APPNOTE 4.5.3).
				w.u16(0x0001);
				w.u16(extra64(e) - 4);
				if (e.big) {
					w.u64(e.size);
					w.u64(e.size);
				}
				if (e.far) w.u64(e.offset);
			}
		}
		return w.bytes;
	}

	function end() {
		const w = new Writer(endSize);
		const count = laid.length;
		if (zip64) {
			const end64At = centralStart + centralSize;
			w.u32(END64);
			w.u64(44); // size of the rest of this record
			w.u16(MADE_BY);
			w.u16(45);
			w.u32(0);
			w.u32(0);
			w.u64(count);
			w.u64(count);
			w.u64(centralSize);
			w.u64(centralStart);
			w.u32(LOCATOR64);
			w.u32(0);
			w.u64(end64At);
			w.u32(1);
		}
		const cap16 = (v: number) => (zip64 && v >= limits.u16 ? 0xffff : v);
		const cap32 = (v: number) => (zip64 && v >= limits.u32 ? 0xffffffff : v);
		w.u32(END);
		w.u16(0);
		w.u16(0);
		w.u16(cap16(count));
		w.u16(cap16(count));
		w.u32(cap32(centralSize));
		w.u32(cap32(centralStart));
		w.u16(0);
		return w.bytes;
	}

	const pieces: Piece[] = [];
	for (const [i, e] of laid.entries()) {
		const { headerLength } = e;
		pieces.push({
			start: e.offset,
			length: headerLength,
			kind: 'bytes',
			make: () => localHeader(e)
		});
		pieces.push({ start: e.offset + headerLength, length: e.size, kind: 'file', index: i });
		if (e.crc32 === null)
			pieces.push({
				start: e.offset + headerLength + e.size,
				length: e.big ? 24 : 16,
				kind: 'bytes',
				make: () => descriptor(i)
			});
	}
	pieces.push({ start: centralStart, length: centralSize, kind: 'bytes', make: central });
	pieces.push({ start: centralStart + centralSize, length: endSize, kind: 'bytes', make: end });

	/**
	 * Bytes `first` to `last` (inclusive) of the zip, reading files with `open` one at a time.
	 * A part (not starting at 0 or not running to the end) needs `resumable`. The stream fails
	 * if a stored file is not the size the zip was planned with.
	 */
	async function* bytes(open: OpenEntry, first = 0, last = size - 1) {
		if (first < 0 || last >= size || first > last) throw new RangeError('Outside the zip');
		if (!resumable && (first !== 0 || last !== size - 1))
			throw new Error('This zip can only be sent whole');
		for (const p of pieces) {
			const pEnd = p.start + p.length; // exclusive
			if (p.kind === 'file' && p.length === 0) {
				found[p.index] ??= 0; // an empty file's checksum
				continue;
			}
			if (pEnd <= first) continue;
			if (p.start > last) break;
			const from = Math.max(first, p.start) - p.start;
			const to = Math.min(last + 1, pEnd) - p.start; // exclusive
			if (p.kind === 'bytes') {
				yield p.make().subarray(from, to);
				continue;
			}
			const checking = found[p.index] === null;
			let crc = 0;
			let sent = 0;
			const want = to - from;
			for await (const chunk of await open(p.index, from)) {
				// Range reads of the last file may run past what this request wants.
				const take = chunk.length > want - sent ? chunk.subarray(0, want - sent) : chunk;
				if (take.length === 0) continue;
				if (checking) crc = crc32(take, crc);
				sent += take.length;
				yield take;
				if (sent === want) break;
			}
			if (sent !== want)
				throw new Error(
					`Entry ${p.index} gave ${from + sent} bytes, expected ${laid[p.index].size}`
				);
			if (checking) found[p.index] = crc;
		}
	}

	return { size, resumable, zip64, bytes };
}

export type Zip = ReturnType<typeof createZip>;

/** Turns an async generator into a byte stream that pulls only as fast as it is read. */
export function toStream(source: AsyncGenerator<Uint8Array>, onClose: () => void = () => {}) {
	let closed = false;
	const close = () => {
		if (!closed) {
			closed = true;
			onClose();
		}
	};
	return new ReadableStream<Uint8Array>(
		{
			async pull(controller) {
				try {
					const next = await source.next();
					if (next.done) {
						close();
						controller.close();
					} else controller.enqueue(next.value);
				} catch (error) {
					close();
					controller.error(error);
				}
			},
			async cancel() {
				close();
				await source.return(undefined);
			}
		},
		{ highWaterMark: 0 }
	);
}

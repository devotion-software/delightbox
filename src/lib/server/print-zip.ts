import { crc32 } from 'node:zlib';
import { dosDateTime } from './zip.ts';

// A zip of files made as it streams (step 34): print files, cropped one after another. Unlike
// album zips (zip.ts), sizes are not known before it starts, so the zip has no length and
// cannot resume; each file is whole in memory before its header goes, so no data descriptor
// is needed. Stored, not compressed (JPEGs do not get smaller). No ZIP64: a print order is at
// most 50 files plus a sheet, far below 4 GiB; the stream stops rather than write a bad zip.
// Format: PKWARE APPNOTE.TXT, sections 4.3 and 4.4.

export type MadeFile = { name: string; data: Uint8Array; modified: Date };

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const FLAG_UTF8 = 0x0800;
const MADE_BY = (3 << 8) | 20;
const FILE_MODE = (0o100644 << 16) >>> 0;
const MAX = 0xffffffff;

const encoder = new TextEncoder();

function record(size: number, write: (v: DataView) => void) {
	const bytes = new Uint8Array(size);
	write(new DataView(bytes.buffer));
	return bytes;
}

/** The zip's bytes, file by file as `files` gives them. */
export async function* streamZip(files: AsyncIterable<MadeFile>): AsyncGenerator<Uint8Array> {
	const done: {
		name: Uint8Array;
		crc: number;
		size: number;
		offset: number;
		dos: ReturnType<typeof dosDateTime>;
	}[] = [];
	let offset = 0;
	for await (const file of files) {
		const name = encoder.encode(file.name);
		const crc = crc32(file.data);
		const size = file.data.length;
		const dos = dosDateTime(file.modified);
		if (offset + 30 + name.length + size >= MAX || done.length >= 0xfffe)
			throw new Error('Print files too large for one zip');
		yield record(30 + name.length, (v) => {
			v.setUint32(0, LOCAL, true);
			v.setUint16(4, 20, true);
			v.setUint16(6, FLAG_UTF8, true);
			v.setUint16(8, 0, true);
			v.setUint16(10, dos.time, true);
			v.setUint16(12, dos.date, true);
			v.setUint32(14, crc, true);
			v.setUint32(18, size, true);
			v.setUint32(22, size, true);
			v.setUint16(26, name.length, true);
			v.setUint16(28, 0, true);
			new Uint8Array(v.buffer).set(name, 30);
		});
		yield file.data;
		done.push({ name, crc, size, offset, dos });
		offset += 30 + name.length + size;
	}
	const centralStart = offset;
	let centralSize = 0;
	for (const f of done) {
		const entry = record(46 + f.name.length, (v) => {
			v.setUint32(0, CENTRAL, true);
			v.setUint16(4, MADE_BY, true);
			v.setUint16(6, 20, true);
			v.setUint16(8, FLAG_UTF8, true);
			v.setUint16(10, 0, true);
			v.setUint16(12, f.dos.time, true);
			v.setUint16(14, f.dos.date, true);
			v.setUint32(16, f.crc, true);
			v.setUint32(20, f.size, true);
			v.setUint32(24, f.size, true);
			v.setUint16(28, f.name.length, true);
			v.setUint16(30, 0, true);
			v.setUint16(32, 0, true);
			v.setUint16(34, 0, true);
			v.setUint16(36, 0, true);
			v.setUint32(38, FILE_MODE, true);
			v.setUint32(42, f.offset, true);
			new Uint8Array(v.buffer).set(f.name, 46);
		});
		centralSize += entry.length;
		yield entry;
	}
	if (centralStart + centralSize >= MAX) throw new Error('Print files too large for one zip');
	yield record(22, (v) => {
		v.setUint32(0, END, true);
		v.setUint16(4, 0, true);
		v.setUint16(6, 0, true);
		v.setUint16(8, done.length, true);
		v.setUint16(10, done.length, true);
		v.setUint32(12, centralSize, true);
		v.setUint32(16, centralStart, true);
		v.setUint16(20, 0, true);
	});
}

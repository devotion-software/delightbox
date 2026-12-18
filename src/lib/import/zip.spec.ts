import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { readZip, ZipError } from './zip.ts';

// A small zip writer, so each case is exactly what the test says.
type Entry = {
	name: string | Uint8Array;
	data?: Uint8Array;
	deflate?: boolean;
	utf8?: boolean;
	encrypted?: boolean;
	mtime?: number;
	method?: number;
};

function makeZip(entries: Entry[], { zip64 = false, comment = '' } = {}) {
	const parts: Uint8Array[] = [];
	const central: Uint8Array[] = [];
	let offset = 0;
	const push = (b: Uint8Array) => {
		parts.push(b);
		offset += b.byteLength;
	};
	for (const e of entries) {
		const name = typeof e.name === 'string' ? new TextEncoder().encode(e.name) : e.name;
		const raw = e.data ?? new Uint8Array();
		const body = e.deflate ? new Uint8Array(deflateRawSync(raw)) : raw;
		const method = e.method ?? (e.deflate ? 8 : 0);
		const flags = (e.utf8 ? 0x800 : 0) | (e.encrypted ? 1 : 0);
		const ts = e.mtime === undefined ? new Uint8Array() : timestamp(e.mtime);
		const at = offset;

		const local = new DataView(new ArrayBuffer(30));
		local.setUint32(0, 0x04034b50, true);
		local.setUint16(4, 20, true);
		local.setUint16(6, flags, true);
		local.setUint16(8, method, true);
		local.setUint16(10, 0x6000, true); // 12:00
		local.setUint16(12, (46 << 9) | (6 << 5) | 14, true); // 14 June 2026
		local.setUint32(18, body.byteLength, true);
		local.setUint32(22, raw.byteLength, true);
		local.setUint16(26, name.byteLength, true);
		push(new Uint8Array(local.buffer));
		push(name);
		push(body);

		const z64 = zip64 ? zip64Extra(raw.byteLength, body.byteLength, at) : new Uint8Array();
		const c = new DataView(new ArrayBuffer(46));
		c.setUint32(0, 0x02014b50, true);
		c.setUint16(4, 20, true);
		c.setUint16(6, 20, true);
		c.setUint16(8, flags, true);
		c.setUint16(10, method, true);
		c.setUint16(12, 0x6000, true);
		c.setUint16(14, (46 << 9) | (6 << 5) | 14, true);
		c.setUint32(20, zip64 ? 0xffffffff : body.byteLength, true);
		c.setUint32(24, zip64 ? 0xffffffff : raw.byteLength, true);
		c.setUint16(28, name.byteLength, true);
		c.setUint16(30, z64.byteLength + ts.byteLength, true);
		c.setUint32(42, zip64 ? 0xffffffff : at, true);
		central.push(new Uint8Array(c.buffer), name, z64, ts);
	}
	const cdStart = offset;
	for (const b of central) push(b);
	const cdSize = offset - cdStart;
	if (zip64) {
		const recordAt = offset;
		const r = new DataView(new ArrayBuffer(56));
		r.setUint32(0, 0x06064b50, true);
		r.setBigUint64(4, 44n, true);
		r.setBigUint64(24, BigInt(entries.length), true);
		r.setBigUint64(32, BigInt(entries.length), true);
		r.setBigUint64(40, BigInt(cdSize), true);
		r.setBigUint64(48, BigInt(cdStart), true);
		push(new Uint8Array(r.buffer));
		const l = new DataView(new ArrayBuffer(20));
		l.setUint32(0, 0x07064b50, true);
		l.setBigUint64(8, BigInt(recordAt), true);
		l.setUint32(16, 1, true);
		push(new Uint8Array(l.buffer));
	}
	const commentBytes = new TextEncoder().encode(comment);
	const end = new DataView(new ArrayBuffer(22));
	end.setUint32(0, 0x06054b50, true);
	end.setUint16(8, zip64 ? 0xffff : entries.length, true);
	end.setUint16(10, zip64 ? 0xffff : entries.length, true);
	end.setUint32(12, zip64 ? 0xffffffff : cdSize, true);
	end.setUint32(16, zip64 ? 0xffffffff : cdStart, true);
	end.setUint16(20, commentBytes.byteLength, true);
	push(new Uint8Array(end.buffer));
	push(commentBytes);
	return new Blob(parts as BlobPart[]);
}

function zip64Extra(size: number, compressed: number, at: number) {
	const v = new DataView(new ArrayBuffer(28));
	v.setUint16(0, 0x0001, true);
	v.setUint16(2, 24, true);
	v.setBigUint64(4, BigInt(size), true);
	v.setBigUint64(12, BigInt(compressed), true);
	v.setBigUint64(20, BigInt(at), true);
	return new Uint8Array(v.buffer);
}

function timestamp(seconds: number) {
	const v = new DataView(new ArrayBuffer(9));
	v.setUint16(0, 0x5455, true);
	v.setUint16(2, 5, true);
	v.setUint8(4, 1);
	v.setUint32(5, seconds, true);
	return new Uint8Array(v.buffer);
}

const bytes = (n: number, seed = 1) => Uint8Array.from({ length: n }, (_, i) => (i * seed) % 251);
const text = async (b: Blob) => new Uint8Array(await b.arrayBuffer());

describe('reading zips', () => {
	it('lists files (not folders) and reads stored and compressed ones', async () => {
		const photo = bytes(5000, 7);
		const repetitive = new Uint8Array(20000).fill(65);
		const zip = makeZip([
			{ name: 'Smith Wedding/' },
			{ name: 'Smith Wedding/Ceremony/IMG_0001.jpg', data: photo },
			{ name: 'Smith Wedding/notes.txt', data: repetitive, deflate: true }
		]);
		const entries = await readZip(zip);
		expect(entries.map((e) => [e.path, e.size, e.readable])).toEqual([
			['Smith Wedding/Ceremony/IMG_0001.jpg', 5000, true],
			['Smith Wedding/notes.txt', 20000, true]
		]);
		expect(await text(await entries[0].open())).toEqual(photo);
		expect(await text(await entries[1].open())).toEqual(repetitive);
		expect(entries[0].lastModified).toBe(new Date(2026, 5, 14, 12, 0, 0).getTime());
	});

	it('reads ZIP64 zips, and the Unix modified time when given', async () => {
		const data = bytes(3000, 3);
		const zip = makeZip([{ name: 'big/IMG_1.CR3', data, mtime: 1_781_000_000 }], {
			zip64: true
		});
		const [entry] = await readZip(zip);
		expect(entry).toMatchObject({ path: 'big/IMG_1.CR3', size: 3000 });
		expect(entry.lastModified).toBe(1_781_000_000_000);
		expect(await text(await entry.open())).toEqual(data);
	});

	it('finds the end of the zip past a comment', async () => {
		const zip = makeZip([{ name: 'a.jpg', data: bytes(10) }], { comment: 'x'.repeat(5000) });
		expect((await readZip(zip)).map((e) => e.path)).toEqual(['a.jpg']);
	});

	it('names: UTF-8 with or without the flag; older zips in code page 437', async () => {
		const cp437 = Uint8Array.from([0x43, 0x61, 0x66, 0x82, 0x2e, 0x6a, 0x70, 0x67]); // Café.jpg
		const zip = makeZip([
			{ name: 'Zoë & Siân/1.jpg', data: bytes(4), utf8: true },
			{ name: 'Łódź/2.jpg', data: bytes(4) },
			{ name: cp437, data: bytes(4) },
			{ name: 'Windows\\3.jpg', data: bytes(4) }
		]);
		expect((await readZip(zip)).map((e) => e.path)).toEqual([
			'Zoë & Siân/1.jpg',
			'Łódź/2.jpg',
			'Café.jpg',
			'Windows/3.jpg'
		]);
	});

	it('refuses password-protected zips, and things that are not zips', async () => {
		await expect(
			readZip(makeZip([{ name: 'a.jpg', data: bytes(4), encrypted: true }]))
		).rejects.toMatchObject({
			reason: 'encrypted'
		});
		await expect(readZip(new Blob(['just some text, nothing more here']))).rejects.toMatchObject({
			reason: 'not_a_zip'
		});
		await expect(readZip(new Blob([]))).rejects.toBeInstanceOf(ZipError);
	});

	it('lists other packing methods as unreadable rather than failing', async () => {
		const [entry] = await readZip(makeZip([{ name: 'a.jpg', data: bytes(4), method: 12 }]));
		expect(entry.readable).toBe(false);
	});

	it('a damaged or cut-off zip is caught', async () => {
		const zip = makeZip([{ name: 'a.jpg', data: bytes(4000) }]);
		const whole = new Uint8Array(await zip.arrayBuffer());
		// The end record intact, the file data cut away.
		const cut = new Blob([whole.slice(0, 100), whole.slice(4030)]);
		await expect(readZip(cut).then((e) => e[0].open())).rejects.toMatchObject({
			reason: 'damaged'
		});
	});

	it('never unpacks more than the zip says a file holds', async () => {
		const zip = makeZip([{ name: 'bomb.jpg', data: new Uint8Array(1_000_000), deflate: true }]);
		const whole = new Uint8Array(await zip.arrayBuffer());
		// Claim it unpacks to 10 bytes, in both headers.
		const view = new DataView(whole.buffer);
		view.setUint32(22, 10, true);
		const central = whole.findLastIndex(
			(_, i) => i + 4 <= whole.length && view.getUint32(i, true) === 0x02014b50
		);
		view.setUint32(central + 24, 10, true);
		const [entry] = await readZip(new Blob([whole]));
		expect(entry.size).toBe(10);
		await expect(entry.open()).rejects.toMatchObject({ reason: 'damaged' });
	});
});

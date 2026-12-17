import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { readZip } from './read-zip.test-helper.ts';
import { createZip, dosDateTime, toStream, type ZipEntry, type ZipLimits } from './zip.ts';

const encoder = new TextEncoder();

/** Files of different lengths and contents. */
const files = [
	encoder.encode('The first photo. '.repeat(20)),
	new Uint8Array(Array.from({ length: 1000 }, (_, i) => (i * 7) % 256)),
	encoder.encode('x'),
	new Uint8Array(0)
];
const names = ['IMG_0001.jpg', 'Ceremony/Zoë & Ben.jpg', 'Ceremony/写真.jpg', 'Empty/empty.jpg'];
const when = new Date('2026-06-14T15:42:18Z');

function entries(knownCrc: boolean[] = files.map(() => true)): ZipEntry[] {
	return files.map((f, i) => ({
		name: names[i],
		size: f.length,
		crc32: knownCrc[i] ? crc32(f) : null,
		modified: when
	}));
}

/** Reads entry files in awkward 7-byte chunks, from `start`; records what was opened. */
function opener(contents = files) {
	const opened: { index: number; start: number; cancelled: boolean }[] = [];
	const open = (index: number, start: number) => {
		const record = { index, start, cancelled: false };
		opened.push(record);
		const data = contents[index].subarray(start);
		let at = 0;
		return Promise.resolve(
			new ReadableStream<Uint8Array>({
				pull(controller) {
					if (at >= data.length) return controller.close();
					controller.enqueue(data.slice(at, at + 7));
					at += 7;
				},
				cancel() {
					record.cancelled = true;
				}
			})
		);
	};
	return { open, opened };
}

async function collect(source: AsyncIterable<Uint8Array>) {
	const parts: Uint8Array[] = [];
	for await (const p of source) parts.push(p);
	return Buffer.concat(parts);
}

async function wholeZip(list: ZipEntry[], limits?: ZipLimits) {
	const zip = createZip(list, limits);
	const bytes = await collect(zip.bytes(opener().open));
	return { zip, bytes };
}

describe('album zips', () => {
	it('writes a zip an independent reader opens, with names, sizes, checksums and dates', async () => {
		const { zip, bytes } = await wholeZip(entries());
		expect(bytes.length).toBe(zip.size);
		expect(zip.resumable).toBe(true);
		expect(zip.zip64).toBe(false);
		const read = await readZip(bytes);
		expect(read.map((e) => e.name)).toEqual(names);
		for (const [i, e] of read.entries()) {
			expect(e.size).toBe(files[i].length);
			expect(e.crc32).toBe(crc32(files[i]));
			expect(e.actualCrc32).toBe(e.crc32);
			expect(Buffer.compare(e.data!, Buffer.from(files[i]))).toBe(0);
			// DOS times count in 2-second steps.
			expect(e.modified.toISOString()).toBe('2026-06-14T15:42:18.000Z');
		}
	});

	it('works out unknown checksums while streaming, and then can only be sent whole', async () => {
		const { zip, bytes } = await wholeZip(entries([true, false, true, false]));
		expect(zip.resumable).toBe(false);
		expect(bytes.length).toBe(zip.size);
		const read = await readZip(bytes);
		expect(read.map((e) => e.name)).toEqual(names);
		for (const [i, e] of read.entries()) {
			expect(e.crc32).toBe(crc32(files[i]));
			expect(e.actualCrc32).toBe(e.crc32);
		}
		await expect(zip.bytes(opener().open, 10).next()).rejects.toThrow('only be sent whole');
	});

	it('makes the same bytes every time, so any range matches the whole zip', async () => {
		const { zip, bytes } = await wholeZip(entries());
		const { bytes: again } = await wholeZip(entries());
		expect(Buffer.compare(bytes, again)).toBe(0);
		const cuts = [
			[0, 0],
			[5, 40],
			[29, 31], // the end of the first header and the start of its data
			[100, 800],
			[350, zip.size - 1], // from inside a file to the end
			[zip.size - 30, zip.size - 1], // the end records
			[zip.size - 1, zip.size - 1]
		];
		for (const [first, last] of cuts) {
			const part = await collect(zip.bytes(opener().open, first, last));
			expect(Buffer.compare(part, bytes.subarray(first, last + 1)), `${first}-${last}`).toBe(0);
		}
		// Files wholly outside the range are not read; one cut into is read from the cut.
		const { open, opened } = opener();
		await collect(zip.bytes(open, 500, 600));
		expect(opened.map((o) => o.index)).toEqual([1]);
		expect(opened[0].start).toBeGreaterThan(0);
	});

	it('switches to ZIP64 past the limits, and the reader still opens it', async () => {
		const many = [...entries(), ...entries()].map((e, i) => ({ ...e, name: `${i}-${e.name}` }));
		const limits = { u16: 5, u32: 1500 };
		const zip = createZip(many, limits);
		expect(zip.zip64).toBe(true);
		const bytes = await collect(
			zip.bytes((i, start) => opener([...files, ...files]).open(i, start))
		);
		expect(bytes.length).toBe(zip.size);
		const read = await readZip(bytes);
		expect(read).toHaveLength(8);
		for (const [i, e] of read.entries()) {
			expect(e.name).toBe(many[i].name);
			expect(e.actualCrc32).toBe(e.crc32);
			expect(e.size).toBe(many[i].size);
		}
		// Ordinary limits for the same files: no ZIP64.
		expect(createZip(many).zip64).toBe(false);
	});

	it('writes files of 4 GiB or more with ZIP64 sizes, checksums known or not', async () => {
		// Lowered limits: the 340- and 1000-byte files count as big, the others do not.
		const limits = { u16: 0xffff, u32: 300 };
		for (const known of [true, false]) {
			const list = entries(files.map(() => known));
			const { zip, bytes } = await wholeZip(list, limits);
			expect(zip.zip64).toBe(true);
			expect(bytes.length).toBe(zip.size);
			const read = await readZip(bytes);
			expect(read.map((e) => e.name)).toEqual(names);
			for (const [i, e] of read.entries()) {
				expect(e.size).toBe(files[i].length);
				expect(e.crc32).toBe(crc32(files[i]));
				expect(Buffer.compare(e.data!, Buffer.from(files[i]))).toBe(0);
			}
			if (known) {
				// Resumable as before: any range matches the whole zip.
				const part = await collect(zip.bytes(opener().open, 20, 900));
				expect(Buffer.compare(part, bytes.subarray(20, 901))).toBe(0);
			}
		}
	});

	it('writes small files the same way whether or not a big file shares the zip', async () => {
		const small = entries().slice(2);
		const { bytes: alone } = await wholeZip(small);
		const header = (b: Buffer) => b.subarray(0, 30 + new TextEncoder().encode(names[2]).length);
		const { bytes: shared } = await wholeZip(small, { u16: 0xffff, u32: 300 });
		expect(Buffer.compare(header(alone), header(shared))).toBe(0);
	});

	it('fails rather than send a broken zip when a stored file is not the planned size', async () => {
		const zip = createZip(entries());
		const short = files.map((f, i) => (i === 1 ? f.subarray(0, 900) : f));
		await expect(collect(zip.bytes(opener(short).open))).rejects.toThrow('expected 1000');
	});

	it('stops reading storage when the download is cancelled', async () => {
		const big = new Uint8Array(10_000);
		const zip = createZip([{ name: 'a.jpg', size: big.length, crc32: crc32(big), modified: when }]);
		const { open, opened } = opener([big]);
		let closed = 0;
		const reader = toStream(zip.bytes(open), () => closed++).getReader();
		await reader.read(); // the header
		await reader.read(); // the first chunk of the file
		await reader.cancel();
		expect(closed).toBe(1);
		expect(opened[0].cancelled).toBe(true);
	});

	it('keeps dates inside what a zip can hold', () => {
		expect(dosDateTime(new Date('1970-01-01T00:00:00Z'))).toEqual(
			dosDateTime(new Date('1980-01-01T00:00:00Z'))
		);
		const d = dosDateTime(new Date('2026-12-31T23:59:59Z'));
		expect(d.date).toBe(((2026 - 1980) << 9) | (12 << 5) | 31);
		expect(d.time).toBe((23 << 11) | (59 << 5) | 29);
	});
});

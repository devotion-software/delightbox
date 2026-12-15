import { crc32 } from 'node:zlib';
import yauzl from 'yauzl';

// Opens a zip with an independent reader (yauzl), for tests of our zip writer. yauzl checks
// each entry's size but not its checksum, so the checksum is worked out here and compared.

export type ReadEntry = {
	name: string;
	size: number;
	crc32: number;
	/** Checksum of the bytes actually read, to compare with crc32. */
	actualCrc32: number;
	modified: Date;
	data: Buffer | null;
};

export async function readZip(zip: Uint8Array, { keepData = true } = {}) {
	const file = await yauzl.fromBufferPromise(Buffer.from(zip), {
		lazyEntries: true,
		strictFileNames: true
	});
	const entries: ReadEntry[] = [];
	for await (const entry of file.eachEntry()) {
		const stream = await file.openReadStreamPromise(entry);
		let crc = 0;
		const chunks: Buffer[] = [];
		for await (const chunk of stream as AsyncIterable<Buffer>) {
			crc = crc32(chunk, crc);
			if (keepData) chunks.push(chunk);
		}
		entries.push({
			name: entry.fileName,
			size: entry.uncompressedSize,
			crc32: entry.crc32,
			actualCrc32: crc,
			modified: entry.getLastModDate({ timezone: 'UTC' }),
			data: keepData ? Buffer.concat(chunks) : null
		});
	}
	file.close();
	return entries;
}

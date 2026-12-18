// Reading parts of a file without loading all of it: a Blob in the browser, a stored file on
// the server (range reads), or bytes in memory. Metadata usually sits at the start of a file
// (or, for some videos, the end), so a 100 GB file costs a few small reads.

export type ByteSource = {
	readonly size: number;
	/** Up to `length` bytes from `at`; fewer at the end of the file, none past it. */
	read(at: number, length: number): Promise<Uint8Array>;
};

export const bytesSource = (bytes: Uint8Array): ByteSource => ({
	size: bytes.length,
	read: (at, length) =>
		Promise.resolve(
			bytes.subarray(Math.max(0, at), Math.max(0, Math.min(at + length, bytes.length)))
		)
});

/** Reading the file itself failed (storage down, say): not a problem with the file. */
export class SourceReadError extends Error {
	constructor(readonly cause: unknown) {
		super('Could not read the file');
		this.name = 'SourceReadError';
	}
}

/**
 * A source that reads whole blocks and keeps them, so many small reads near each other
 * (walking a file's structure) cost one read each block.
 */
export function cachedSource(
	size: number,
	readRange: (at: number, length: number) => Promise<Uint8Array>,
	blockSize = 256 * 1024,
	maxBlocks = 64
): ByteSource {
	const blocks = new Map<number, Promise<Uint8Array>>();
	const block = (n: number) => {
		let found = blocks.get(n);
		if (!found) {
			const start = n * blockSize;
			found = readRange(start, Math.min(blockSize, size - start)).catch((error) => {
				blocks.delete(n);
				throw new SourceReadError(error);
			});
			blocks.set(n, found);
			if (blocks.size > maxBlocks) blocks.delete(blocks.keys().next().value!);
		}
		return found;
	};
	return {
		size,
		async read(at, length) {
			const start = Math.max(0, at);
			const end = Math.min(size, at + length);
			if (end <= start) return new Uint8Array(0);
			const first = Math.floor(start / blockSize);
			const last = Math.floor((end - 1) / blockSize);
			if (first === last) {
				const b = await block(first);
				return b.subarray(start - first * blockSize, end - first * blockSize);
			}
			const out = new Uint8Array(end - start);
			for (let n = first; n <= last; n++) {
				const b = await block(n);
				const from = Math.max(start, n * blockSize);
				const to = Math.min(end, n * blockSize + b.length);
				out.set(b.subarray(from - n * blockSize, to - n * blockSize), from - start);
			}
			return out;
		}
	};
}

export const blobSource = (blob: Blob): ByteSource =>
	cachedSource(
		blob.size,
		async (at, length) => new Uint8Array(await blob.slice(at, at + length).arrayBuffer())
	);

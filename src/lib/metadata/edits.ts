// Changes to a file as a list of edits, applied without copying the parts that stay the same:
// in the browser the result is a Blob made of slices of the original and the new bytes.

export type Edit = {
	/** Where the change starts in the original file. */
	at: number;
	/** How many original bytes it replaces. */
	remove: number;
	/** What goes there instead (empty to cut). Same length as `remove` for an in-place change. */
	insert: Uint8Array;
};

/** An in-place change. */
export const patch = (at: number, bytes: Uint8Array): Edit => ({
	at,
	remove: bytes.length,
	insert: bytes
});
/** Takes bytes out. */
export const cut = (at: number, length: number): Edit => ({
	at,
	remove: length,
	insert: new Uint8Array(0)
});

/**
 * Sorts edits and merges in-place patches that overlap (later ones win), so they can be
 * applied in one pass. Cuts and resizes must not overlap anything else.
 */
export function normalise(edits: Edit[]): Edit[] {
	const sorted = edits
		.map((e, seq) => ({ ...e, seq }))
		.sort((a, b) => a.at - b.at || a.seq - b.seq);
	const out: (Edit & { seq: number })[] = [];
	for (const e of sorted) {
		const prev = out.at(-1);
		if (prev && e.at < prev.at + prev.remove) {
			const inPlace = prev.remove === prev.insert.length && e.remove === e.insert.length;
			if (!inPlace) throw new Error('Overlapping edits');
			const end = Math.max(prev.at + prev.remove, e.at + e.remove);
			const merged = new Uint8Array(end - prev.at);
			merged.set(prev.insert, 0);
			merged.set(e.insert, e.at - prev.at);
			out[out.length - 1] = { at: prev.at, remove: merged.length, insert: merged, seq: e.seq };
		} else {
			out.push(e);
		}
	}
	return out.map(({ at, remove, insert }) => ({ at, remove, insert }));
}

/** The file with the edits applied, as a Blob that shares the unchanged parts. */
export function applyToBlob(blob: Blob, edits: Edit[], type = blob.type): Blob {
	if (edits.length === 0) return blob;
	const parts: BlobPart[] = [];
	let at = 0;
	for (const e of normalise(edits)) {
		if (e.at > at) parts.push(blob.slice(at, e.at));
		if (e.insert.length) parts.push(e.insert as Uint8Array<ArrayBuffer>);
		at = e.at + e.remove;
	}
	if (at < blob.size) parts.push(blob.slice(at));
	return new Blob(parts, { type });
}

/** The same, for bytes in memory (tests and small files). */
export function applyToBytes(bytes: Uint8Array, edits: Edit[]): Uint8Array {
	const parts: Uint8Array[] = [];
	let at = 0;
	for (const e of normalise(edits)) {
		if (e.at > at) parts.push(bytes.subarray(at, e.at));
		parts.push(e.insert);
		at = e.at + e.remove;
	}
	if (at < bytes.length) parts.push(bytes.subarray(at));
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let o = 0;
	for (const p of parts) {
		out.set(p, o);
		o += p.length;
	}
	return out;
}

const CRC_TABLE = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();

/** CRC-32 (as PNG chunks use), in plain JavaScript so it runs in the browser too. */
export function crc32(...parts: Uint8Array[]) {
	let c = 0xffffffff;
	for (const bytes of parts)
		for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
}

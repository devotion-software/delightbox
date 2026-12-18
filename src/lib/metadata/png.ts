import { applyToBytes, crc32, cut, patch, type Edit } from './edits.ts';
import type { MetadataKind } from './kinds.ts';
import { bytesSource, type ByteSource } from './source.ts';
import { editTiff, type MetadataFound } from './tiff.ts';
import { decodeText, xmpKinds } from './xmp.ts';

// Metadata in a PNG: the eXIf chunk (edited entry by entry, its checksum recomputed), text
// chunks (by keyword) and tIME. Other chunks, the colour profile and the picture are kept.

const TEXT_KINDS: Record<string, MetadataKind> = {
	title: 'captions',
	description: 'captions',
	comment: 'captions',
	disclaimer: 'captions',
	warning: 'captions',
	author: 'creator',
	copyright: 'creator',
	'creation time': 'dates',
	source: 'camera',
	software: 'other'
};

const MAX_CHUNK = 16 * 1024 * 1024;

const u32be = (b: Uint8Array, at: number) =>
	((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;

/** Inflates zlib data (browsers and Node both have DecompressionStream). Null if it fails. */
async function inflate(bytes: Uint8Array, max = 16 * 1024 * 1024): Promise<Uint8Array | null> {
	try {
		const stream = new Blob([bytes as Uint8Array<ArrayBuffer>])
			.stream()
			.pipeThrough(new DecompressionStream('deflate'));
		const parts: Uint8Array[] = [];
		let total = 0;
		for await (const part of stream as unknown as AsyncIterable<Uint8Array>) {
			parts.push(part);
			total += part.length;
			if (total > max) return null;
		}
		const out = new Uint8Array(total);
		let at = 0;
		for (const p of parts) {
			out.set(p, at);
			at += p.length;
		}
		return out;
	} catch {
		return null;
	}
}

/** The text of a tEXt, zTXt or iTXt chunk after its keyword; null if it cannot be read. */
async function chunkText(type: string, data: Uint8Array, nul: number): Promise<string | null> {
	if (type === 'tEXt') return decodeText(data.subarray(nul + 1));
	if (type === 'zTXt') {
		const inflated = await inflate(data.subarray(nul + 2));
		return inflated && decodeText(inflated);
	}
	// iTXt: compression flag, method, language NUL, translated keyword NUL, text.
	const compressed = data[nul + 1] === 1;
	const language = data.indexOf(0, nul + 3);
	const translated = language < 0 ? -1 : data.indexOf(0, language + 1);
	if (translated < 0) return null;
	const rest = data.subarray(translated + 1);
	if (!compressed) return new TextDecoder().decode(rest);
	const inflated = await inflate(rest);
	return inflated && new TextDecoder().decode(inflated);
}

/** The kinds in a tEXt, zTXt or iTXt chunk. */
async function textKinds(type: string, data: Uint8Array): Promise<Set<MetadataKind>> {
	const nul = data.indexOf(0);
	const keyword = decodeText(data.subarray(0, nul < 0 ? data.length : nul));
	if (keyword === 'XML:com.adobe.xmp') {
		const xmp = nul < 0 ? null : await chunkText(type, data, nul);
		// Unreadable XMP could hold anything.
		return xmp === null ? new Set(['location', 'other']) : xmpKinds(xmp);
	}
	// ImageMagick's hex copies of EXIF, IPTC or XMP can hold anything, location included.
	if (/^Raw profile type /i.test(keyword)) return new Set(['location', 'other']);
	return new Set([TEXT_KINDS[keyword.toLowerCase()] ?? 'other']);
}

export async function editPng(
	src: ByteSource,
	remove: ReadonlySet<MetadataKind>,
	options: { removable: ReadonlySet<MetadataKind> }
): Promise<MetadataFound> {
	const edits: Edit[] = [];
	const found = new Set<MetadataKind>();
	const removed = new Set<MetadataKind>();
	const effective = new Set([...remove].filter((k) => options.removable.has(k)));
	for (let at = 8, chunks = 0; at + 12 <= src.size && chunks < 1_000_000; chunks++) {
		const head = await src.read(at, 8);
		const length = u32be(head, 0);
		const type = decodeText(head.subarray(4, 8));
		const dataStart = at + 8;
		const end = dataStart + length + 4;
		if (end > src.size) break;
		if (
			length <= MAX_CHUNK &&
			(type === 'eXIf' || type === 'tEXt' || type === 'zTXt' || type === 'iTXt' || type === 'tIME')
		) {
			const data = (await src.read(dataStart, length)).slice();
			if (type === 'eXIf') {
				const r = await editTiff(bytesSource(data), 0, remove, {
					removable: options.removable,
					thumbnail: true
				});
				r.found.forEach((k) => found.add(k));
				r.removed.forEach((k) => removed.add(k));
				if (r.edits.length) {
					const changed = applyToBytes(data, r.edits);
					const crc = new Uint8Array(4);
					new DataView(crc.buffer).setUint32(0, crc32(head.subarray(4, 8), changed));
					const out = new Uint8Array(changed.length + 4);
					out.set(changed);
					out.set(crc, changed.length);
					edits.push(patch(dataStart, out));
				}
			} else {
				const kinds =
					type === 'tIME' ? new Set<MetadataKind>(['dates']) : await textKinds(type, data);
				for (const k of kinds) found.add(k);
				if ([...kinds].some((k) => effective.has(k))) {
					for (const k of kinds) removed.add(k);
					edits.push(cut(at, end - at));
				}
			}
		}
		if (type === 'IEND') break;
		at = end;
	}
	return { edits, found, removed };
}

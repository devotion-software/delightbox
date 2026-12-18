import { cut, patch, type Edit } from './edits.ts';
import type { MetadataKind } from './kinds.ts';
import type { ByteSource } from './source.ts';
import { editTiff, type MetadataFound } from './tiff.ts';
import { decodeText, xmpKinds } from './xmp.ts';

// Metadata in a WebP: the EXIF chunk (edited entry by entry, in place) and the XMP chunk
// (dropped whole, with the file's size and the VP8X flag put right).

const XMP_FLAG = 0x04;

export async function editWebp(
	src: ByteSource,
	remove: ReadonlySet<MetadataKind>,
	options: { removable: ReadonlySet<MetadataKind> }
): Promise<MetadataFound> {
	const edits: Edit[] = [];
	const found = new Set<MetadataKind>();
	const removed = new Set<MetadataKind>();
	const effective = new Set([...remove].filter((k) => options.removable.has(k)));
	const riff = await src.read(0, 12);
	const view = new DataView(riff.buffer, riff.byteOffset, riff.byteLength);
	let riffSize = view.getUint32(4, true);
	let vp8x: { at: number; flags: number } | null = null;
	let cutBytes = 0;
	for (let at = 12, n = 0; at + 8 <= src.size && n < 10_000; n++) {
		const head = await src.read(at, 8);
		const type = decodeText(head.subarray(0, 4));
		const size = new DataView(head.buffer, head.byteOffset, 8).getUint32(4, true);
		const span = 8 + size + (size % 2);
		const data = at + 8;
		if (type === 'VP8X') vp8x = { at: data, flags: (await src.read(data, 1))[0] };
		else if (type === 'EXIF') {
			const start = await src.read(data, 6);
			const skip = decodeText(start) === 'Exif\0\0' ? 6 : 0;
			const r = await editTiff(src, data + skip, remove, {
				removable: options.removable,
				thumbnail: true,
				end: data + size
			});
			r.found.forEach((k) => found.add(k));
			r.removed.forEach((k) => removed.add(k));
			edits.push(...r.edits);
		} else if (type === 'XMP ') {
			const kinds = xmpKinds(decodeText(await src.read(data, Math.min(size, 16 * 1024 * 1024))));
			for (const k of kinds) found.add(k);
			if ([...kinds].some((k) => effective.has(k))) {
				for (const k of kinds) removed.add(k);
				edits.push(cut(at, span));
				cutBytes += span;
				if (vp8x) vp8x.flags &= ~XMP_FLAG;
			}
		}
		at += span;
	}
	if (cutBytes) {
		riffSize -= cutBytes;
		const size = new Uint8Array(4);
		new DataView(size.buffer).setUint32(0, riffSize, true);
		edits.push(patch(4, size));
		if (vp8x) edits.push(patch(vp8x.at, new Uint8Array([vp8x.flags])));
	}
	return { edits, found, removed };
}

import { readSegments, startsWith, TruncatedJpegError, type Segment } from '../jpeg/read.ts';
import { cut, patch, type Edit } from './edits.ts';
import { photoshopKinds } from './iptc.ts';
import type { MetadataKind } from './kinds.ts';
import type { ByteSource } from './source.ts';
import { editTiff, type MetadataFound } from './tiff.ts';
import { blankXmp, decodeText, xmpKinds } from './xmp.ts';

// Metadata in a JPEG: EXIF (edited entry by entry), XMP, Photoshop/IPTC blocks and comments
// (dropped whole when they hold a kind being removed). The colour profile (APP2 ICC), JFIF,
// Adobe and multi-picture segments are always kept, and the picture is never touched.
// In place (`inPlace`, for JPEGs inside raw files): nothing can be cut, so blocks are blanked.

const APP1 = 0xe1;
const APP13 = 0xed;
const COM = 0xfe;
const EXIF_ID = 'Exif\0\0';
const XMP_ID = 'http://ns.adobe.com/xap/1.0/\0';
const XMP_EXT_ID = 'http://ns.adobe.com/xmp/extension/\0';
const PHOTOSHOP_ID = 'Photoshop 3.0\0';
/** The most of a JPEG's start read for its metadata. */
export const JPEG_HEADER_MAX = 16 * 1024 * 1024;

export async function editJpeg(
	src: ByteSource,
	remove: ReadonlySet<MetadataKind>,
	options: { removable: ReadonlySet<MetadataKind>; inPlace?: boolean; base?: number }
): Promise<MetadataFound> {
	const base = options.base ?? 0;
	const edits: Edit[] = [];
	const found = new Set<MetadataKind>();
	const removed = new Set<MetadataKind>();
	const effective = new Set([...remove].filter((k) => options.removable.has(k)));
	// Most headers fit in the first 256 KB; read more only for a long one.
	let bytes = await src.read(base, 256 * 1024);
	let segments: Segment[];
	try {
		({ segments } = readSegments(bytes));
	} catch (error) {
		if (!(error instanceof TruncatedJpegError) || bytes.length < 256 * 1024) throw error;
		bytes = await src.read(base, JPEG_HEADER_MAX);
		({ segments } = readSegments(bytes));
	}

	const drop = (s: Segment, idLength: number, kinds: Set<MetadataKind>) => {
		for (const k of kinds) removed.add(k);
		if (!options.inPlace) edits.push(cut(base + s.start, s.end - s.start));
		else {
			const from = s.dataStart + idLength;
			const blank =
				s.marker === APP1 && idLength === XMP_ID.length
					? blankXmp(s.end - from)
					: new Uint8Array(s.end - from);
			edits.push(patch(base + from, blank));
		}
	};
	const holds = (kinds: Set<MetadataKind>) => [...kinds].some((k) => effective.has(k));

	// XMP: the main packet and any extended parts (a long packet's overflow) are one packet,
	// read and removed together. Extended parts are put in order by their offset.
	const isXmp = (s: Segment) => s.marker === APP1 && startsWith(bytes, s.dataStart, XMP_ID);
	const isExtended = (s: Segment) =>
		s.marker === APP1 && startsWith(bytes, s.dataStart, XMP_EXT_ID);
	const xmpSegments = segments.filter(isXmp);
	const extended = segments.filter(isExtended);
	const extendedText = extended
		.map((s) => {
			const at = s.dataStart + XMP_EXT_ID.length;
			// GUID (32), full length (4), this part's offset (4), then the data.
			const offset =
				((bytes[at + 36] << 24) |
					(bytes[at + 37] << 16) |
					(bytes[at + 38] << 8) |
					bytes[at + 39]) >>>
				0;
			// A part too short for its header is read whole (it could hold anything).
			const data = s.end - at >= 40 ? at + 40 : at;
			return { offset, text: decodeText(bytes.subarray(data, s.end)) };
		})
		.sort((x, y) => x.offset - y.offset)
		.map((part) => part.text)
		.join('');
	const xmpText =
		xmpSegments.map((s) => decodeText(bytes.subarray(s.dataStart, s.end))).join('') + extendedText;
	if (xmpSegments.length || extended.length) {
		const kinds = xmpKinds(xmpText);
		for (const k of kinds) found.add(k);
		if (holds(kinds)) {
			for (const s of xmpSegments) drop(s, XMP_ID.length, kinds);
			for (const s of extended) drop(s, XMP_EXT_ID.length, kinds);
		}
	}
	for (const s of segments) {
		if (s.marker === APP1 && startsWith(bytes, s.dataStart, EXIF_ID)) {
			const r = await editTiff(src, base + s.dataStart + EXIF_ID.length, remove, {
				removable: options.removable,
				thumbnail: true,
				end: base + s.end
			});
			r.found.forEach((k) => found.add(k));
			r.removed.forEach((k) => removed.add(k));
			edits.push(...r.edits);
		} else if (s.marker === APP13 && startsWith(bytes, s.dataStart, PHOTOSHOP_ID)) {
			const kinds = photoshopKinds(bytes.subarray(s.dataStart + PHOTOSHOP_ID.length, s.end));
			for (const k of kinds) found.add(k);
			if (holds(kinds)) drop(s, PHOTOSHOP_ID.length, kinds);
		} else if (s.marker === COM) {
			found.add('captions');
			if (effective.has('captions')) drop(s, 0, new Set(['captions']));
		}
	}
	return { edits, found, removed };
}

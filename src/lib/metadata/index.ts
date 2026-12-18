import { RAW_EXTENSIONS, extensionOf } from '../upload/raw.ts';
import type { Edit } from './edits.ts';
import { editIso, isoKind } from './isobmff.ts';
import { editJpeg } from './jpeg.ts';
import { METADATA_KINDS, ordered, type MetadataKind } from './kinds.ts';
import { editPng } from './png.ts';
import { SourceReadError, type ByteSource } from './source.ts';
import { isTiffHeader, type MetadataFound } from './tiff.ts';
import { editTiffFile } from './tiff-file.ts';
import { editWebp } from './webp.ts';

// Metadata choices at upload (owner, 17 Dec 2026): what a file holds, and the edits that take
// out the kinds the photographer chose to remove. Only metadata changes: the picture or video
// is never re-encoded. The same code checks uploads on the server (with nothing to remove).

export type { MetadataKind } from './kinds.ts';

export type MetadataResult = {
	/** The format, as named to photographers; null if metadata cannot be edited in it. */
	format: string | null;
	/** The kinds this format lets us remove. */
	removable: MetadataKind[];
	/** The kinds the file held. */
	found: MetadataKind[];
	/** The kinds removed, including any that shared a block with a chosen one (XMP, IPTC). */
	removed: MetadataKind[];
	/** In file order once normalised; empty when nothing changes. */
	edits: Edit[];
};

const ALL = new Set<MetadataKind>(METADATA_KINDS);
/** Raw files keep camera data and maker notes: raw software needs them. */
const RAW = new Set<MetadataKind>(['location', 'dates', 'creator', 'captions']);
const LOCATION = new Set<MetadataKind>(['location']);

type Handler = {
	format: string;
	removable: ReadonlySet<MetadataKind>;
	run: (remove: ReadonlySet<MetadataKind>) => Promise<MetadataFound>;
};

function handlerFor(
	src: ByteSource,
	head: Uint8Array,
	filename: string,
	embedded: boolean
): Handler | null {
	const ext = extensionOf(filename);
	const raw = RAW_EXTENSIONS.has(ext);
	if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff)
		return { format: 'JPEG', removable: ALL, run: (r) => editJpeg(src, r, { removable: ALL }) };
	if (head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47)
		return { format: 'PNG', removable: ALL, run: (r) => editPng(src, r, { removable: ALL }) };
	if (
		String.fromCharCode(...head.subarray(0, 4)) === 'RIFF' &&
		String.fromCharCode(...head.subarray(8, 12)) === 'WEBP'
	)
		return { format: 'WebP', removable: ALL, run: (r) => editWebp(src, r, { removable: ALL }) };
	if (isTiffHeader(head)) {
		const removable = raw ? RAW : ALL;
		return {
			format: raw ? ext.toUpperCase() : 'TIFF',
			removable,
			run: (r) => editTiffFile(src, r, { removable, embedded: raw && embedded })
		};
	}
	const iso = isoKind(head);
	if (iso === 'heif')
		return {
			format: ext === 'avif' ? 'AVIF' : 'HEIC',
			removable: ALL,
			run: (r) => editIso(src, 'heif', r, { removable: ALL })
		};
	if (iso === 'cr3')
		return {
			format: 'CR3',
			removable: RAW,
			run: (r) => editIso(src, 'cr3', r, { removable: RAW })
		};
	if (iso === 'video')
		return {
			format: ext ? ext.toUpperCase() : 'video',
			removable: LOCATION,
			run: (r) => editIso(src, 'video', r, { removable: LOCATION })
		};
	return null;
}

/**
 * What metadata a file holds, and the edits that remove `remove` where the format allows.
 * `embedded`: also edit JPEGs inside raw files (the browser does; reading a whole raw file
 * from storage on the server would be slow, so its check reads the main structure only).
 * A damaged or unexpected file is reported as not editable rather than failing.
 */
export async function analyseMetadata(
	src: ByteSource,
	filename: string,
	remove: Iterable<MetadataKind>,
	{ embedded = true } = {}
): Promise<MetadataResult> {
	const head = await src.read(0, 64);
	const handler = handlerFor(src, head, filename, embedded);
	const none = { format: null, removable: [], found: [], removed: [], edits: [] };
	if (!handler) return none;
	try {
		const r = await handler.run(new Set(remove));
		return {
			format: handler.format,
			removable: ordered(handler.removable),
			found: ordered(r.found),
			removed: ordered(r.removed),
			edits: r.edits
		};
	} catch (error) {
		if (error instanceof SourceReadError) throw error;
		return none;
	}
}

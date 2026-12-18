import { patch, type Edit } from './edits.ts';
import type { MetadataKind } from './kinds.ts';
import type { ByteSource } from './source.ts';
import { editTiff, type IfdTable, type MetadataFound } from './tiff.ts';
import { blankXmp, decodeText, xmpKinds } from './xmp.ts';

// Files made of ISO media boxes: HEIC and AVIF photos, Canon CR3 raw files, MP4 and MOV
// videos. Everything is edited in place, so no box moves and no offset changes:
// - HEIC/AVIF: the EXIF item edited entry by entry; an XMP item blanked.
// - CR3: its TIFF blocks (CMT1 main, CMT2 EXIF, CMT4 GPS) edited, maker notes (CMT3) kept.
// - Video: location boxes renamed "free", which every reader skips. Only location can be
//   removed from videos (owner, 17 Dec 2026).

type Box = { type: string; start: number; header: number; end: number; uuid?: string };

const CANON_UUID = '85c0b687820f11e08111f4ce462b6a48';
const XMP_UUID = 'be7acfcb97a942e89c71999491e3afac';
const FREE = new Uint8Array([0x66, 0x72, 0x65, 0x65]);
const MAX_READ = 64 * 1024 * 1024;

const u16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u32 = (b: Uint8Array, at: number) =>
	((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const uint = (b: Uint8Array, at: number, size: number) => {
	let v = 0;
	for (let i = 0; i < size; i++) v = v * 256 + b[at + i];
	return v;
};
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');

/** The boxes between `start` and `end`. */
export async function boxes(src: ByteSource, start: number, end: number): Promise<Box[]> {
	const out: Box[] = [];
	for (let at = start; at + 8 <= end && out.length < 10_000;) {
		const h = await src.read(at, 32);
		if (h.length < 8) break;
		let size = u32(h, 0);
		let header = 8;
		if (size === 1) {
			size = uint(h, 8, 8);
			header = 16;
		} else if (size === 0) size = end - at;
		if (size < header || at + size > end) break;
		const type = decodeText(h.subarray(4, 8));
		const box: Box = { type, start: at, header, end: at + size };
		if (type === 'uuid') {
			box.uuid = hex(h.subarray(header, header + 16));
			box.header += 16;
		}
		out.push(box);
		at += size;
	}
	return out;
}

const content = (b: Box) => b.start + b.header;

export type IsoKind = 'heif' | 'cr3' | 'video';

/** Which kind of ISO media file this is, from its first bytes; null if it is not one. */
export function isoKind(head: Uint8Array): IsoKind | null {
	if (head.length < 12) return null;
	const type = decodeText(head.subarray(4, 8));
	if (type !== 'ftyp') {
		// Old QuickTime files may start straight with these.
		return ['moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(type) ? 'video' : null;
	}
	const brand = decodeText(head.subarray(8, 12));
	if (brand === 'crx ') return 'cr3';
	if (
		['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1', 'avif', 'avis'].includes(brand)
	)
		return 'heif';
	return 'video';
}

export async function editIso(
	src: ByteSource,
	kind: IsoKind,
	remove: ReadonlySet<MetadataKind>,
	options: { removable: ReadonlySet<MetadataKind> }
): Promise<MetadataFound> {
	const result: MetadataFound = { edits: [], found: new Set(), removed: new Set() };
	const effective = new Set([...remove].filter((k) => options.removable.has(k)));
	const top = await boxes(src, 0, src.size);
	const add = (r: MetadataFound) => {
		r.found.forEach((k) => result.found.add(k));
		r.removed.forEach((k) => result.removed.add(k));
		result.edits.push(...r.edits);
	};
	const xmp = async (at: number, length: number) => {
		if (length > MAX_READ) return;
		const kinds = xmpKinds(decodeText(await src.read(at, length)));
		kinds.forEach((k) => result.found.add(k));
		if ([...kinds].some((k) => effective.has(k))) {
			kinds.forEach((k) => result.removed.add(k));
			result.edits.push(patch(at, blankXmp(length)));
		}
	};

	if (kind === 'heif') {
		const meta = top.find((b) => b.type === 'meta');
		if (!meta) return result;
		const children = await boxes(src, content(meta) + 4, meta.end);
		const items = await heifItems(src, children);
		for (const item of items) {
			if (item.type === 'Exif') {
				const start = await src.read(item.at, 4);
				const tiffAt = item.at + 4 + u32(start, 0);
				add(
					await editTiff(src, tiffAt, remove, {
						removable: options.removable,
						thumbnail: true,
						end: item.at + item.length
					})
				);
			} else if (item.type === 'mime' && item.contentType === 'application/rdf+xml') {
				await xmp(item.at, item.length);
			}
		}
	} else if (kind === 'cr3') {
		const moov = top.find((b) => b.type === 'moov');
		const canon =
			moov && (await boxes(src, content(moov), moov.end)).find((b) => b.uuid === CANON_UUID);
		if (canon) {
			const tables: Record<string, IfdTable> = { CMT1: 'ifd0', CMT2: 'exif', CMT4: 'gps' };
			for (const b of await boxes(src, content(canon), canon.end)) {
				const first = tables[b.type];
				if (!first) continue; // CMT3 is the maker notes: always kept in raw files
				add(
					await editTiff(src, content(b), remove, {
						removable: options.removable,
						thumbnail: false,
						first,
						end: b.end
					})
				);
			}
		}
		for (const b of top) if (b.uuid === XMP_UUID) await xmp(content(b), b.end - content(b));
	} else {
		const moov = top.find((b) => b.type === 'moov');
		if (moov) await videoLocation(src, moov, effective, result);
	}
	return result;
}

type HeifItem = { id: number; type: string; contentType: string; at: number; length: number };

/** HEIF items with their type and where their single extent is. */
async function heifItems(src: ByteSource, children: Box[]): Promise<HeifItem[]> {
	const iinf = children.find((b) => b.type === 'iinf');
	const iloc = children.find((b) => b.type === 'iloc');
	const idat = children.find((b) => b.type === 'idat');
	if (!iinf || !iloc) return [];
	const types = new Map<number, { type: string; contentType: string }>();
	const infoVersion = (await src.read(content(iinf), 1))[0];
	for (const infe of await boxes(src, content(iinf) + 4 + (infoVersion === 0 ? 2 : 4), iinf.end)) {
		if (infe.type !== 'infe') continue;
		const b = await src.read(content(infe), Math.min(infe.end - content(infe), 4096));
		const version = b[0];
		if (version < 2) continue;
		let at = 4;
		const id = version === 2 ? u16(b, at) : u32(b, at);
		at += version === 2 ? 2 : 4;
		at += 2; // protection index
		const type = decodeText(b.subarray(at, at + 4));
		at += 4;
		const nameEnd = b.indexOf(0, at);
		let contentType = '';
		if (type === 'mime' && nameEnd >= 0) {
			const typeEnd = b.indexOf(0, nameEnd + 1);
			contentType = decodeText(b.subarray(nameEnd + 1, typeEnd < 0 ? b.length : typeEnd));
		}
		types.set(id, { type, contentType });
	}
	const b = await src.read(content(iloc), Math.min(iloc.end - content(iloc), 1024 * 1024));
	const version = b[0];
	const offsetSize = b[4] >> 4;
	const lengthSize = b[4] & 15;
	const baseSize = b[5] >> 4;
	const indexSize = version >= 1 ? b[5] & 15 : 0;
	let at = 6;
	const count = version < 2 ? u16(b, at) : u32(b, at);
	at += version < 2 ? 2 : 4;
	const items: HeifItem[] = [];
	for (let i = 0; i < count && at < b.length; i++) {
		const id = version < 2 ? u16(b, at) : u32(b, at);
		at += version < 2 ? 2 : 4;
		let construction = 0;
		if (version >= 1) {
			construction = u16(b, at) & 15;
			at += 2;
		}
		at += 2; // data reference index
		const baseOffset = uint(b, at, baseSize);
		at += baseSize;
		const extents = u16(b, at);
		at += 2;
		let first: { offset: number; length: number } | null = null;
		for (let e = 0; e < extents; e++) {
			at += indexSize;
			const offset = uint(b, at, offsetSize);
			at += offsetSize;
			const length = uint(b, at, lengthSize);
			at += lengthSize;
			first ??= { offset, length };
		}
		const info = types.get(id);
		if (!info || !first || extents !== 1) continue;
		const origin = construction === 0 ? 0 : construction === 1 && idat ? content(idat) : null;
		if (origin === null) continue;
		const start = origin + baseOffset + first.offset;
		const length = first.length || src.size - start;
		items.push({ id, ...info, at: start, length });
	}
	return items;
}

const LOCATION_KEY = /^com\.apple\.quicktime\.location\./;

/** Renames a video's location boxes "free": ©xyz and loci in udta, and location items in meta. */
async function videoLocation(
	src: ByteSource,
	moov: Box,
	effective: ReadonlySet<MetadataKind>,
	result: MetadataFound
) {
	const hide = (b: Box) => {
		result.found.add('location');
		if (effective.has('location')) {
			result.edits.push(patch(b.start + 4, FREE));
			result.removed.add('location');
		}
	};
	const inMoov = await boxes(src, content(moov), moov.end);
	const metas: Box[] = inMoov.filter((b) => b.type === 'meta');
	for (const udta of inMoov.filter((b) => b.type === 'udta')) {
		for (const b of await boxes(src, content(udta), udta.end)) {
			if (b.type === '©xyz' || b.type === 'loci') hide(b);
			else if (b.type === 'meta') metas.push(b);
		}
	}
	for (const meta of metas) {
		// QuickTime's meta has no version field; MP4's does.
		const peek = await src.read(content(meta), 8);
		const start = decodeText(peek.subarray(4, 8)) === 'hdlr' ? content(meta) : content(meta) + 4;
		const children = await boxes(src, start, meta.end);
		const keys = children.find((b) => b.type === 'keys');
		const ilst = children.find((b) => b.type === 'ilst');
		const names: string[] = [];
		if (keys) {
			const k = await src.read(content(keys), Math.min(keys.end - content(keys), 1024 * 1024));
			const count = u32(k, 4);
			for (let i = 0, at = 8; i < count && at + 8 <= k.length; i++) {
				const size = u32(k, at);
				if (size < 8) break;
				names.push(decodeText(k.subarray(at + 8, at + size)));
				at += size;
			}
		}
		if (!ilst) continue;
		for (const item of await boxes(src, content(ilst), ilst.end)) {
			const raw = await src.read(item.start + 4, 4);
			const index = u32(raw, 0);
			const name = names[index - 1] ?? '';
			if (LOCATION_KEY.test(name) || item.type === '©xyz') hide(item);
		}
	}
}

export type { Edit };

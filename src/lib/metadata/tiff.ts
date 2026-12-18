import { patch, type Edit } from './edits.ts';
import { iptcKinds, photoshopKinds } from './iptc.ts';
import type { MetadataKind } from './kinds.ts';
import type { ByteSource } from './source.ts';
import { decodeText, xmpKinds } from './xmp.ts';

// Metadata in TIFF structures: EXIF (in JPEG, PNG, WebP, HEIC), TIFF files, and most camera
// raw files. Entries are taken out of their table in place (later entries move up, the
// table's end is zeroed) and their values elsewhere are zeroed, so no offset anywhere in the
// file changes. Only tags listed here are ever removed: everything that describes the picture
// itself (its size, strips, colour, orientation) is left alone.

type Kind = MetadataKind;
export type IfdTable = 'ifd0' | 'exif' | 'gps';

const IFD0: Record<number, Kind> = {
	0x010e: 'captions', // ImageDescription
	0x010f: 'camera', // Make
	0x0110: 'camera', // Model
	0x0131: 'other', // Software
	0x0132: 'dates', // DateTime
	0x013b: 'creator', // Artist
	0x013c: 'other', // HostComputer
	0x4746: 'other', // Rating
	0x4749: 'other', // RatingPercent
	0x8298: 'creator', // Copyright
	0x9c9b: 'captions', // XPTitle
	0x9c9c: 'captions', // XPComment
	0x9c9d: 'creator', // XPAuthor
	0x9c9e: 'captions', // XPKeywords
	0x9c9f: 'captions', // XPSubject
	0xa420: 'other', // ImageUniqueID (sometimes in IFD0)
	0xc62f: 'camera' // CameraSerialNumber (DNG)
};

const EXIF: Record<number, Kind> = {
	0x829a: 'camera', // ExposureTime
	0x829d: 'camera', // FNumber
	0x8822: 'camera', // ExposureProgram
	0x8824: 'camera', // SpectralSensitivity
	0x8827: 'camera', // ISO
	0x8830: 'camera',
	0x8831: 'camera',
	0x8832: 'camera',
	0x8833: 'camera',
	0x8834: 'camera',
	0x8835: 'camera',
	0x9003: 'dates', // DateTimeOriginal
	0x9004: 'dates', // DateTimeDigitized
	0x9010: 'dates', // OffsetTime
	0x9011: 'dates',
	0x9012: 'dates',
	0x9201: 'camera', // ShutterSpeedValue
	0x9202: 'camera', // ApertureValue
	0x9203: 'camera', // BrightnessValue
	0x9204: 'camera', // ExposureBiasValue
	0x9205: 'camera', // MaxApertureValue
	0x9206: 'camera', // SubjectDistance
	0x9207: 'camera', // MeteringMode
	0x9208: 'camera', // LightSource
	0x9209: 'camera', // Flash
	0x920a: 'camera', // FocalLength
	0x9214: 'camera', // SubjectArea
	0x927c: 'other', // MakerNote
	0x9286: 'captions', // UserComment
	0x9290: 'dates', // SubSecTime
	0x9291: 'dates',
	0x9292: 'dates',
	0xa20e: 'camera', // FocalPlaneXResolution
	0xa20f: 'camera',
	0xa210: 'camera',
	0xa215: 'camera', // ExposureIndex
	0xa217: 'camera', // SensingMethod
	0xa300: 'camera', // FileSource
	0xa301: 'camera', // SceneType
	0xa401: 'camera', // CustomRendered
	0xa402: 'camera', // ExposureMode
	0xa403: 'camera', // WhiteBalance
	0xa404: 'camera', // DigitalZoomRatio
	0xa405: 'camera', // FocalLengthIn35mmFilm
	0xa406: 'camera', // SceneCaptureType
	0xa407: 'camera', // GainControl
	0xa408: 'camera', // Contrast
	0xa409: 'camera', // Saturation
	0xa40a: 'camera', // Sharpness
	0xa40b: 'camera', // DeviceSettingDescription
	0xa40c: 'camera', // SubjectDistanceRange
	0xa420: 'other', // ImageUniqueID
	0xa430: 'creator', // CameraOwnerName
	0xa431: 'camera', // BodySerialNumber
	0xa432: 'camera', // LensSpecification
	0xa433: 'camera', // LensMake
	0xa434: 'camera', // LensModel
	0xa435: 'camera' // LensSerialNumber
};

const TAG_EXIF_IFD = 0x8769;
const TAG_GPS_IFD = 0x8825;
const TAG_XMP = 0x02bc;
const TAG_IPTC = 0x83bb;
const TAG_PHOTOSHOP = 0x8649;
const TAG_THUMB_OFFSET = 0x0201;
const TAG_THUMB_LENGTH = 0x0202;

/** Bytes per value of each TIFF type. */
const UNIT: Record<number, number> = {
	1: 1,
	2: 1,
	3: 2,
	4: 4,
	5: 8,
	6: 1,
	7: 1,
	8: 2,
	9: 4,
	10: 8,
	11: 4,
	12: 8,
	13: 4
};
/** Largest value zeroed or read (a bad count must not make a huge edit). */
const MAX_VALUE = 16 * 1024 * 1024;

export type TiffOptions = {
	/** Kinds that may be removed here (raw files keep camera data and maker notes). */
	removable: ReadonlySet<Kind>;
	/** Follow the first IFD's next pointer to a thumbnail (EXIF); TIFF files' later IFDs are pages. */
	thumbnail: boolean;
	/** What the first IFD holds: IFD0 usually; a CR3 keeps its EXIF and GPS IFDs in TIFF blocks of their own. */
	first?: IfdTable;
	/** Where the TIFF block ends in the file; nothing past it is read or changed. */
	end?: number;
};

export type MetadataFound = { edits: Edit[]; found: Set<Kind>; removed: Set<Kind> };

type Entry = {
	tag: number;
	type: number;
	count: number;
	raw: Uint8Array;
	size: number;
	offset: number | null;
};

/** Whether these bytes start a TIFF structure this reads (II or MM; TIFF, ORF and RW2 magics). */
export function isTiffHeader(b: Uint8Array) {
	if (b.length < 8) return false;
	const little = b[0] === 0x49 && b[1] === 0x49;
	if (!little && !(b[0] === 0x4d && b[1] === 0x4d)) return false;
	const magic = little ? b[2] | (b[3] << 8) : (b[2] << 8) | b[3];
	return magic === 42 || magic === 0x4f52 || magic === 0x5352 || magic === 0x55;
}

export async function editTiff(
	src: ByteSource,
	base: number,
	remove: ReadonlySet<Kind>,
	options: TiffOptions
): Promise<MetadataFound> {
	const edits: Edit[] = [];
	const found = new Set<Kind>();
	const removed = new Set<Kind>();
	const end = Math.min(options.end ?? src.size, src.size);
	const header = await src.read(base, 8);
	if (!isTiffHeader(header)) return { edits, found, removed };
	const little = header[0] === 0x49;
	const u16 = (b: Uint8Array, at: number) =>
		little ? b[at] | (b[at + 1] << 8) : (b[at] << 8) | b[at + 1];
	const u32 = (b: Uint8Array, at: number) =>
		(little
			? b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)
			: (b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
	const put16 = (b: Uint8Array, at: number, v: number) => {
		if (little) b.set([v & 255, v >> 8], at);
		else b.set([v >> 8, v & 255], at);
	};
	const effective = new Set([...remove].filter((k) => options.removable.has(k)));
	const inside = (offset: number, size: number) =>
		offset >= 8 && size <= MAX_VALUE && base + offset + size <= end;
	const seen = new Set<number>();

	async function readIfd(offset: number) {
		if (seen.has(offset) || !inside(offset, 2)) return null;
		seen.add(offset);
		const head = await src.read(base + offset, 2);
		const count = head.length === 2 ? u16(head, 0) : 0;
		if (count === 0 || count > 1000 || !inside(offset, 2 + count * 12 + 4)) return null;
		const table = (await src.read(base + offset, 2 + count * 12 + 4)).slice();
		const entries: Entry[] = [];
		for (let i = 0; i < count; i++) {
			const at = 2 + i * 12;
			const type = u16(table, at + 2);
			const n = u32(table, at + 4);
			const size = (UNIT[type] ?? 1) * n;
			entries.push({
				tag: u16(table, at),
				type,
				count: n,
				raw: table.subarray(at, at + 12),
				size,
				offset: size > 4 ? u32(table, at + 8) : null
			});
		}
		return { offset, table, entries, next: u32(table, 2 + count * 12) };
	}

	async function valueOf(e: Entry) {
		if (e.offset === null) return e.raw.subarray(8, 8 + e.size);
		if (!inside(e.offset, e.size)) return new Uint8Array(0);
		return src.read(base + e.offset, e.size);
	}

	const zeroValue = (e: Entry) => {
		if (e.offset !== null && inside(e.offset, e.size))
			edits.push(patch(base + e.offset, new Uint8Array(e.size)));
	};

	/** Writes the table without `drop`, its next pointer `next`, and zeros where entries were. */
	const rewrite = (
		ifd: NonNullable<Awaited<ReturnType<typeof readIfd>>>,
		drop: Set<Entry>,
		next: number
	) => {
		const kept = ifd.entries.filter((e) => !drop.has(e));
		const out = new Uint8Array(ifd.table.length);
		put16(out, 0, kept.length);
		kept.forEach((e, i) => out.set(e.raw, 2 + i * 12));
		const nextAt = 2 + kept.length * 12;
		const nextBytes = new Uint8Array(4);
		new DataView(nextBytes.buffer).setUint32(0, next, little);
		out.set(nextBytes, nextAt);
		edits.push(patch(base + ifd.offset, out));
	};

	/** Zeroes an IFD's values and table (a GPS IFD, or a thumbnail's). */
	async function wipe(offset: number) {
		const ifd = await readIfd(offset);
		if (!ifd) return;
		for (const e of ifd.entries) zeroValue(e);
		edits.push(patch(base + offset, new Uint8Array(ifd.table.length)));
	}

	/** A block of whole metadata (XMP, IPTC, Photoshop) stored as one tag's value. */
	async function block(e: Entry, kindsOf: (b: Uint8Array) => Set<Kind>, drop: Set<Entry>) {
		const kinds = kindsOf(await valueOf(e));
		for (const k of kinds) found.add(k);
		if ([...kinds].some((k) => effective.has(k))) {
			drop.add(e);
			zeroValue(e);
			for (const k of kinds) removed.add(k);
		}
	}

	async function edit(offset: number, table: IfdTable, thumbnail: boolean) {
		const ifd = await readIfd(offset);
		if (!ifd) return;
		const drop = new Set<Entry>();
		if (table === 'gps') {
			found.add('location');
			if (effective.has('location')) {
				for (const e of ifd.entries) zeroValue(e);
				for (const e of ifd.entries) drop.add(e);
				removed.add('location');
			}
		} else {
			for (const e of ifd.entries) {
				if (table === 'ifd0' && e.tag === TAG_EXIF_IFD) {
					await edit(u32(e.raw, 8), 'exif', false);
				} else if (table === 'ifd0' && e.tag === TAG_GPS_IFD) {
					const gps = u32(e.raw, 8);
					const has = await readIfd(gps);
					seen.delete(gps);
					if (!has) continue;
					found.add('location');
					if (effective.has('location')) {
						await wipe(gps);
						drop.add(e);
						removed.add('location');
					}
				} else if (table === 'ifd0' && e.tag === TAG_XMP) {
					await block(e, (b) => xmpKinds(decodeText(b)), drop);
				} else if (table === 'ifd0' && e.tag === TAG_IPTC) {
					await block(e, iptcKinds, drop);
				} else if (table === 'ifd0' && e.tag === TAG_PHOTOSHOP) {
					await block(e, photoshopKinds, drop);
				} else {
					const kind = (table === 'ifd0' ? IFD0 : EXIF)[e.tag];
					if (!kind) continue;
					found.add(kind);
					if (effective.has(kind)) {
						drop.add(e);
						zeroValue(e);
						removed.add(kind);
					}
				}
			}
		}
		let next = ifd.next;
		if (thumbnail && next) {
			// IFD1: the thumbnail EXIF carries, a small copy of the picture.
			found.add('other');
			if (effective.has('other')) {
				const thumb = await readIfd(next);
				seen.delete(next);
				if (thumb) {
					const at = thumb.entries.find((e) => e.tag === TAG_THUMB_OFFSET);
					const length = thumb.entries.find((e) => e.tag === TAG_THUMB_LENGTH);
					if (at && length) {
						const from = u32(at.raw, 8);
						const size = length.type === 3 ? u16(length.raw, 8) : u32(length.raw, 8);
						if (inside(from, size)) edits.push(patch(base + from, new Uint8Array(size)));
					}
				}
				await wipe(next);
				next = 0;
				removed.add('other');
			}
		}
		if (drop.size || next !== ifd.next) rewrite(ifd, drop, next);
	}

	await edit(u32(header, 4), options.first ?? 'ifd0', options.thumbnail);
	return { edits, found, removed };
}

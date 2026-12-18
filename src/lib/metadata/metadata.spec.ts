import exifr from 'exifr';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { applyToBytes, crc32, cut, normalise, patch } from './edits.ts';
import { analyseMetadata, type MetadataKind } from './index.ts';
import { describeKinds, METADATA_KINDS, presetOf } from './kinds.ts';
import { bytesSource, cachedSource, type ByteSource } from './source.ts';
import { ascii, box, buildTiff, concat, rationals, short, text } from './test-files.ts';

/** Tags as exifr reads them (an independent reader). */
const parseTags = async (bytes: Uint8Array): Promise<Record<string, unknown>> =>
	((await exifr.parse(Buffer.from(bytes), true)) as Record<string, unknown> | undefined) ?? {};

// Each format: a real file with every kind of metadata, then each choice, checked with an
// independent reader (exifr, and sharp/libvips), and the picture checked unchanged.

const EXIF = {
	IFD0: {
		Make: 'Nikon',
		Model: 'Z8',
		Artist: 'Ann Photo',
		Copyright: '(c) Ann Photo',
		ImageDescription: 'First dance',
		Software: 'Lightroom',
		DateTime: '2026:06:14 13:05:00'
	},
	IFD2: {
		DateTimeOriginal: '2026:06:14 13:05:00',
		LensModel: 'Z 50mm f/1.2',
		BodySerialNumber: '3001234',
		ExposureTime: '1/250'
	},
	IFD3: {
		GPSLatitudeRef: 'N',
		GPSLatitude: '51/1 30/1 0/1',
		GPSLongitudeRef: 'W',
		GPSLongitude: '0/1 7/1 0/1'
	}
};
const XMP =
	'<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:exif="http://ns.adobe.com/exif/1.0/" exif:GPSLatitude="51,30.0N"><dc:creator><rdf:Seq><rdf:li>Ann</rdf:li></rdf:Seq></dc:creator></rdf:Description></rdf:RDF></x:xmpmeta>';

const picture = () =>
	sharp({ create: { width: 64, height: 48, channels: 3, background: '#a67' } })
		.withExif(EXIF)
		.withXmp(XMP)
		.withIccProfile('p3');

const pixels = (b: Uint8Array) => sharp(b).raw().toBuffer();

async function run(bytes: Uint8Array, name: string, remove: MetadataKind[]) {
	const result = await analyseMetadata(bytesSource(bytes), name, remove);
	return { ...result, out: applyToBytes(bytes, result.edits) };
}

/** EXIF tags as libvips reads them, parsed by exifr (an independent reader). */
async function exifVia(bytes: Uint8Array) {
	const meta = await sharp(bytes).metadata();
	if (!meta.exif) return {};
	return await parseTags(meta.exif.subarray(6));
}

const CAMERA_TAGS = ['Make', 'Model', 'LensModel', 'SerialNumber', 'ExposureTime'];
const ALL_TAGS = [
	...CAMERA_TAGS,
	'Artist',
	'Copyright',
	'ImageDescription',
	'Software',
	'ModifyDate',
	'DateTimeOriginal',
	'GPSLatitude',
	'GPSLongitude'
];

describe('JPEG', () => {
	const make = async () => {
		const jpeg = new Uint8Array(await picture().withMetadata({ orientation: 6 }).jpeg().toBuffer());
		// A comment segment straight after the start marker.
		const comment = concat(new Uint8Array([0xff, 0xfe, 0, 9]), text('Hello'), new Uint8Array(2));
		return concat(jpeg.subarray(0, 2), comment, jpeg.subarray(2));
	};

	it('finds every kind, and keeping everything changes nothing', async () => {
		const bytes = await make();
		const r = await run(bytes, 'a.jpg', []);
		expect(r.format).toBe('JPEG');
		expect(r.found).toEqual([...METADATA_KINDS]);
		expect(r.edits).toEqual([]);
	});

	it('removes location: EXIF GPS and the XMP packet that holds it, and nothing else', async () => {
		const bytes = await make();
		const r = await run(bytes, 'a.jpg', ['location']);
		// The XMP packet also held the creator, so that went with it.
		expect(r.removed).toEqual(['location', 'creator']);
		const tags = await parseTags(r.out);
		expect(tags.GPSLatitude).toBeUndefined();
		expect(tags.latitude).toBeUndefined();
		expect(tags.creator).toBeUndefined();
		expect(tags).toMatchObject({ Make: 'Nikon', Artist: 'Ann Photo', LensModel: 'Z 50mm f/1.2' });
		expect(await pixels(r.out)).toEqual(await pixels(bytes));
	});

	it('removes everything but keeps orientation, colour profile and the picture', async () => {
		const bytes = await make();
		const r = await run(bytes, 'a.jpg', [...METADATA_KINDS]);
		expect(r.removed).toEqual([...METADATA_KINDS]);
		const tags = await parseTags(r.out);
		for (const tag of ALL_TAGS) expect(tags[tag], tag).toBeUndefined();
		const meta = await sharp(r.out).metadata();
		expect(meta.orientation).toBe(6);
		expect(meta.icc).toBeDefined();
		expect(meta.comments ?? []).toEqual([]);
		expect(await pixels(r.out)).toEqual(await pixels(bytes));
		// Nothing left to remove.
		expect((await run(r.out, 'a.jpg', [...METADATA_KINDS])).found).toEqual([]);
	});

	it('removes only the kind chosen', async () => {
		const bytes = await make();
		const r = await run(bytes, 'a.jpg', ['camera']);
		const tags = await parseTags(r.out);
		for (const tag of CAMERA_TAGS) expect(tags[tag], tag).toBeUndefined();
		expect(tags).toMatchObject({
			Artist: 'Ann Photo',
			Copyright: '(c) Ann Photo',
			ImageDescription: 'First dance'
		});
		expect(tags.GPSLatitude).toBeDefined();
		expect(tags.DateTimeOriginal).toBeDefined();
	});
});

describe('PNG', () => {
	const make = async () => {
		const png = new Uint8Array(await picture().png().toBuffer());
		// A tEXt "Author" chunk after the header chunk.
		const data = concat(text('Author'), new Uint8Array([0]), text('Ann'));
		const length = new Uint8Array(4);
		new DataView(length.buffer).setUint32(0, data.length);
		const crc = new Uint8Array(4);
		new DataView(crc.buffer).setUint32(0, crc32(text('tEXt'), data));
		const chunk = concat(length, text('tEXt'), data, crc);
		return concat(png.subarray(0, 33), chunk, png.subarray(33));
	};

	it('removes the creator from EXIF, text chunks and XMP, with valid checksums', async () => {
		const bytes = await make();
		const r = await run(bytes, 'a.png', ['creator']);
		expect(r.format).toBe('PNG');
		const tags = await parseTags(r.out);
		expect(tags.Artist).toBeUndefined();
		expect(tags.Copyright).toBeUndefined();
		expect(tags.Make).toBe('Nikon');
		const meta = await sharp(r.out).metadata();
		expect(meta.comments ?? []).toEqual([]);
		expect(meta.xmp).toBeUndefined();
		// Every chunk's checksum still matches.
		for (let at = 8; at < r.out.length;) {
			const v = new DataView(r.out.buffer, r.out.byteOffset);
			const length = v.getUint32(at);
			const sum = v.getUint32(at + 8 + length);
			expect(crc32(r.out.subarray(at + 4, at + 8 + length))).toBe(sum);
			at += 12 + length;
		}
		expect(await pixels(r.out)).toEqual(await pixels(bytes));
	});
});

describe('WebP', () => {
	it('removes location from EXIF and drops the XMP chunk, keeping the file valid', async () => {
		const bytes = new Uint8Array(await picture().webp({ lossless: true }).toBuffer());
		const r = await run(bytes, 'a.webp', ['location']);
		expect(r.format).toBe('WebP');
		expect(r.removed).toEqual(['location', 'creator']);
		const tags = await exifVia(r.out);
		expect(tags.GPSLatitude).toBeUndefined();
		expect(tags.Make).toBe('Nikon');
		expect((await sharp(r.out).metadata()).xmp).toBeUndefined();
		const riffSize = new DataView(r.out.buffer, r.out.byteOffset).getUint32(4, true);
		expect(riffSize).toBe(r.out.length - 8);
		expect(await pixels(r.out)).toEqual(await pixels(bytes));
	});
});

describe('HEIC and AVIF', () => {
	it('removes everything from the EXIF item and blanks the XMP item, in place', async () => {
		const bytes = new Uint8Array(await picture().avif({ quality: 60 }).toBuffer());
		const r = await run(bytes, 'a.avif', [...METADATA_KINDS]);
		expect(r.format).toBe('AVIF');
		expect(r.found).toEqual(expect.arrayContaining(['location', 'camera', 'creator']));
		expect(r.out.length).toBe(bytes.length);
		const tags = await exifVia(r.out);
		for (const tag of ALL_TAGS) expect(tags[tag], tag).toBeUndefined();
		const xmp = (await sharp(r.out).metadata()).xmp?.toString() ?? '';
		expect(xmp).not.toContain('GPSLatitude');
		expect(await pixels(r.out)).toEqual(await pixels(bytes));
	});
});

const tiffTags = () => ({
	ifd0: {
		0x010e: ascii('First dance'),
		0x010f: ascii('NIKON CORPORATION'),
		0x0110: ascii('NIKON Z 8'),
		0x0131: ascii('Ver.01.00'),
		0x0132: ascii('2026:06:14 13:05:00'),
		0x013b: ascii('Ann Photo'),
		0x8298: ascii('(c) Ann Photo')
	},
	exif: {
		0x9003: ascii('2026:06:14 13:05:00'),
		0xa434: ascii('NIKKOR Z 50mm f/1.2 S'),
		0x927c: { type: 7 as const, data: text('Nikon\0maker notes here'), count: 22 },
		0x829a: rationals([1, 250])
	},
	gps: {
		0x0001: ascii('N'),
		0x0002: rationals([51, 1], [30, 1], [0, 1]),
		0x0003: ascii('W'),
		0x0004: rationals([0, 1], [7, 1], [0, 1])
	}
});

describe('TIFF and raw files', () => {
	it('removes every kind from a TIFF, in place, keeping the picture', async () => {
		const t = tiffTags();
		const bytes = buildTiff({ ...t.ifd0, 0x0112: short(1) }, t.exif, t.gps);
		const before = await parseTags(bytes);
		expect(before).toMatchObject({
			Make: 'NIKON CORPORATION',
			Artist: 'Ann Photo',
			GPSLatitudeRef: 'N'
		});
		const r = await run(bytes, 'scan.tif', [...METADATA_KINDS]);
		expect(r.format).toBe('TIFF');
		expect(r.removed).toEqual([...METADATA_KINDS]);
		expect(r.out.length).toBe(bytes.length);
		const tags = await parseTags(r.out);
		for (const tag of [
			'Make',
			'Model',
			'Artist',
			'Copyright',
			'ImageDescription',
			'Software',
			'ModifyDate',
			'DateTimeOriginal',
			'LensModel',
			'ExposureTime',
			'GPSLatitude',
			'GPSLatitudeRef'
		])
			expect(tags[tag], tag).toBeUndefined();
		expect(tags.Orientation).toBeDefined();
		expect(await pixels(r.out)).toEqual(await pixels(bytes));
	});

	it('keeps camera data and maker notes in a raw file, whatever is chosen', async () => {
		const t = tiffTags();
		const bytes = buildTiff(t.ifd0, t.exif, t.gps);
		const r = await run(bytes, 'DSC_0042.NEF', [...METADATA_KINDS]);
		expect(r.format).toBe('NEF');
		expect(r.removable).toEqual(['location', 'dates', 'creator', 'captions']);
		expect(r.removed).toEqual(['location', 'dates', 'creator', 'captions']);
		const tags = await parseTags(r.out);
		expect(tags).toMatchObject({
			Make: 'NIKON CORPORATION',
			Model: 'NIKON Z 8',
			Software: 'Ver.01.00'
		});
		expect(tags.LensModel).toBe('NIKKOR Z 50mm f/1.2 S');
		expect(tags.Artist).toBeUndefined();
		expect(tags.GPSLatitude).toBeUndefined();
		expect(tags.DateTimeOriginal).toBeUndefined();
	});

	it('also removes location from JPEGs inside a raw file, in place', async () => {
		const t = tiffTags();
		const preview = new Uint8Array(await picture().jpeg().toBuffer());
		const bytes = concat(buildTiff(t.ifd0, t.exif), new Uint8Array(1000), preview);
		const r = await run(bytes, 'P1000001.RW2', ['location']);
		expect(r.removed).toContain('location');
		expect(r.out.length).toBe(bytes.length);
		const inner = r.out.subarray(bytes.length - preview.length);
		const tags = await parseTags(inner);
		expect(tags.GPSLatitude).toBeUndefined();
		expect(tags.Make).toBe('Nikon');
		expect(await pixels(inner)).toEqual(await pixels(preview));
	});
});

const CANON = '85c0b687820f11e08111f4ce462b6a48';

describe('Canon CR3', () => {
	it('edits its TIFF blocks in place and keeps the maker notes', async () => {
		const t = tiffTags();
		const makerNotes = text('Canon maker notes, kept');
		const file = concat(
			box('ftyp', concat(text('crx '), new Uint8Array(4), text('crx isom'))),
			box(
				'moov',
				box(
					'uuid',
					concat(
						box('CMT1', buildTiff(t.ifd0)),
						box('CMT2', buildTiff(t.exif)),
						box('CMT3', makerNotes),
						box('CMT4', buildTiff(t.gps))
					),
					CANON
				)
			),
			box('mdat', new Uint8Array(500))
		);
		const before = await run(file, 'IMG_0001.CR3', []);
		expect(before.format).toBe('CR3');
		expect(before.found).toEqual(['location', 'dates', 'camera', 'creator', 'captions', 'other']);
		const r = await run(file, 'IMG_0001.CR3', [...METADATA_KINDS]);
		expect(r.out.length).toBe(file.length);
		expect(new TextDecoder().decode(r.out)).toContain('Canon maker notes, kept');
		const after = await run(r.out, 'IMG_0001.CR3', []);
		expect(after.found).toEqual(['camera', 'other']);
	});
});

const keysBox = (...names: string[]) =>
	box(
		'keys',
		concat(
			new Uint8Array(4),
			Uint8Array.from([0, 0, 0, names.length]),
			...names.map((n) => {
				const size = new Uint8Array(4);
				new DataView(size.buffer).setUint32(0, 8 + n.length);
				return concat(size, text('mdta'), text(n));
			})
		)
	);
const item = (index: number, value: string) => {
	const type = new Uint8Array(4);
	new DataView(type.buffer).setUint32(0, index);
	const body = box('data', concat(new Uint8Array(8), text(value)));
	const size = new Uint8Array(4);
	new DataView(size.buffer).setUint32(0, 8 + body.length);
	return concat(size, type, body);
};

describe('videos', () => {
	const make = () =>
		concat(
			box('ftyp', concat(text('qt  '), new Uint8Array(4), text('qt  '))),
			box('mdat', new Uint8Array(4096).fill(7)),
			box(
				'moov',
				concat(
					box('mvhd', new Uint8Array(100)),
					box('udta', box('©xyz', text('\0\u0011\u0015Ç+51.5000-000.1167/'))),
					box(
						'meta',
						concat(
							box('hdlr', new Uint8Array(25)),
							keysBox('com.apple.quicktime.location.ISO6709', 'com.apple.quicktime.make'),
							box('ilst', concat(item(1, '+51.5000-000.1167/'), item(2, 'Apple')))
						)
					)
				)
			)
		);

	it('removes location only, by renaming its boxes, and keeps the rest', async () => {
		const file = make();
		const r = await run(file, 'IMG_0001.MOV', [...METADATA_KINDS]);
		expect(r.format).toBe('MOV');
		expect(r.removable).toEqual(['location']);
		expect(r.found).toEqual(['location']);
		expect(r.removed).toEqual(['location']);
		expect(r.out.length).toBe(file.length);
		expect((await run(r.out, 'IMG_0001.MOV', ['location'])).found).toEqual([]);
		const textOut = new TextDecoder('latin1').decode(r.out);
		expect(textOut).toContain('Apple');
		expect(textOut.match(/free/g)).toHaveLength(2);
	});

	it('reads a few kilobytes of a huge video, even with its index at the end', async () => {
		// ftyp, then a 100 GB mdat (64-bit size), then the index.
		const ftyp = box('ftyp', concat(text('isom'), new Uint8Array(4), text('isommp42')));
		const huge = 100_000_000_000;
		const mdatHeader = new Uint8Array(16);
		const v = new DataView(mdatHeader.buffer);
		v.setUint32(0, 1);
		mdatHeader.set(text('mdat'), 4);
		v.setBigUint64(8, BigInt(huge));
		const index = box('moov', box('udta', box('©xyz', text('+51.5-000.1/'))));
		const size = ftyp.length + huge + index.length;
		let bytesRead = 0;
		const raw: ByteSource = {
			size,
			read(at, length) {
				const end = Math.min(at + length, size);
				bytesRead += end - at;
				const out = new Uint8Array(Math.max(0, end - at));
				const place = (from: number, data: Uint8Array) => {
					const s = Math.max(at, from);
					const e = Math.min(end, from + data.length);
					if (s < e) out.set(data.subarray(s - from, e - from), s - at);
				};
				place(0, ftyp);
				place(ftyp.length, mdatHeader);
				place(ftyp.length + huge, index);
				return Promise.resolve(out);
			}
		};
		const src = cachedSource(size, (at, length) => raw.read(at, length));
		const r = await analyseMetadata(src, 'clip.mp4', ['location']);
		expect(r.removed).toEqual(['location']);
		expect(r.edits).toHaveLength(1);
		expect(bytesRead).toBeLessThan(2 * 1024 * 1024);
	});
});

describe('the rest', () => {
	it('says when a file type cannot be edited', async () => {
		const r = await run(text('%PDF-1.4\n%%EOF\n'), 'form.pdf', [...METADATA_KINDS]);
		expect(r).toMatchObject({ format: null, removable: [], edits: [] });
	});

	it('merges overlapping in-place edits, and refuses overlapping cuts', () => {
		const merged = normalise([
			patch(2, new Uint8Array([1, 1, 1])),
			patch(3, new Uint8Array([2, 2]))
		]);
		expect(merged).toEqual([{ at: 2, remove: 3, insert: new Uint8Array([1, 2, 2]) }]);
		expect(() => normalise([cut(2, 4), patch(3, new Uint8Array(1))])).toThrow();
		expect(
			applyToBytes(new Uint8Array([0, 1, 2, 3, 4]), [cut(1, 2), patch(4, new Uint8Array([9]))])
		).toEqual(new Uint8Array([0, 3, 9]));
	});

	it('names presets and lists kinds for messages', () => {
		expect(presetOf([])).toBe('keep');
		expect(presetOf(['location'])).toBe('location');
		expect(presetOf([...METADATA_KINDS].reverse())).toBe('all');
		expect(presetOf(['location', 'dates'])).toBe('custom');
		expect(describeKinds(['dates', 'location'])).toBe('Location and date and time taken');
		expect(describeKinds(['location', 'camera', 'other'])).toBe(
			'Location, camera, lens and settings and everything else'
		);
		expect(describeKinds([])).toBe('Nothing');
	});
});

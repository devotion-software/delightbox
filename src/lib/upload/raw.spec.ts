import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
	jpegAt,
	largestEmbeddedJpeg,
	orientationTransform,
	rawOrientation,
	tiffOrientation
} from './raw.ts';

const jpeg = (width: number, height: number) =>
	sharp({ create: { width, height, channels: 3, background: '#7a6' } })
		.jpeg({ quality: 70 })
		.toBuffer()
		.then((b) => new Uint8Array(b));

/** A lossless JPEG header, as raw files use for sensor data: browsers cannot decode it. */
// prettier-ignore
const lossless = (width: number, height: number) =>
	new Uint8Array([
		0xff, 0xd8, 0xff, 0xc3, 0, 11, 14, height >> 8, height & 255, width >> 8, width & 255, 1, 1,
		0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 1, 0, 0, 1, 2, 3, 0xff, 0xd9
	]);

const join = (...parts: Uint8Array[]) => {
	const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
	let at = 0;
	for (const p of parts) {
		out.set(p, at);
		at += p.length;
	}
	return out;
};

/** A minimal little- or big-endian TIFF header whose first IFD has an orientation tag. */
function tiffWith(orientation: number, little = true) {
	const b = new Uint8Array(26);
	const v = new DataView(b.buffer);
	b.set(little ? [0x49, 0x49, 0x2a, 0] : [0x4d, 0x4d, 0, 0x2a]);
	v.setUint32(4, 8, little);
	v.setUint16(8, 1, little);
	v.setUint16(10, 0x0112, little);
	v.setUint16(12, 3, little);
	v.setUint32(14, 1, little);
	v.setUint16(18, orientation, little);
	return b;
}

describe('previews from camera files', () => {
	it('reads a real JPEG’s size and finds where it ends', async () => {
		const bytes = await jpeg(800, 600);
		expect(jpegAt(bytes, 0)).toEqual({ start: 0, end: bytes.length, width: 800, height: 600 });
		expect(jpegAt(bytes, 1)).toBeNull();
	});

	it('picks the largest JPEG a browser can decode, ignoring sensor data and thumbnails', async () => {
		const thumb = await jpeg(160, 120);
		const full = await jpeg(1200, 800);
		const file = join(
			tiffWith(6),
			new Uint8Array(100).fill(0x11),
			thumb,
			new Uint8Array(50),
			full,
			new Uint8Array([0xff, 0xd8, 0xff]), // a stray start marker
			lossless(6000, 4000),
			new Uint8Array(30)
		);
		const found = largestEmbeddedJpeg(file)!;
		expect(found).toMatchObject({ width: 1200, height: 800 });
		expect(file.subarray(found.start, found.end)).toEqual(full);
	});

	it('finds nothing when the only JPEGs are small or undecodable', async () => {
		expect(largestEmbeddedJpeg(join(await jpeg(160, 120), lossless(6000, 4000)))).toBeNull();
		expect(largestEmbeddedJpeg(new Uint8Array(1000))).toBeNull();
	});

	it('reads the orientation of TIFF-structured files, either byte order, and of a CR3', () => {
		expect(tiffOrientation(tiffWith(6))).toBe(6);
		expect(tiffOrientation(tiffWith(8, false))).toBe(8);
		expect(tiffOrientation(tiffWith(9))).toBeNull();
		expect(rawOrientation(tiffWith(3))).toBe(3);
		const cr3 = join(
			new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x63, 0x72, 0x78, 0x20]),
			new Uint8Array(40),
			new Uint8Array([0, 0, 0, 34, 0x43, 0x4d, 0x54, 0x31]),
			tiffWith(6, false)
		);
		expect(rawOrientation(cr3)).toBe(6);
		expect(rawOrientation(new Uint8Array(64))).toBeNull();
	});

	it('turns pictures the right way up', () => {
		// A 4 × 2 picture; where its top-left and top-right corners land on the canvas.
		const land = (o: number, W: number, H: number) => {
			const [a, b, c, d, e, f] = orientationTransform(o, W, H);
			const at = (x: number, y: number) => [a * x + c * y + e, b * x + d * y + f];
			return [at(0, 0), at(4, 0)];
		};
		expect(land(1, 4, 2)).toEqual([
			[0, 0],
			[4, 0]
		]);
		// Stored turned left (6): shown on a 2 × 4 canvas, top-left goes to the top right.
		expect(land(6, 2, 4)).toEqual([
			[2, 0],
			[2, 4]
		]);
		expect(land(8, 2, 4)).toEqual([
			[0, 4],
			[0, 0]
		]);
		expect(land(3, 4, 2)).toEqual([
			[4, 2],
			[0, 2]
		]);
	});
});

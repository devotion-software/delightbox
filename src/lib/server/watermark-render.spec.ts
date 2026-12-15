import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { LIBRARY_FONTS } from '../design/schema.ts';
import { libraryFontFiles } from './watermark-fonts.ts';
import {
	missingCharacters,
	openFonts,
	placement,
	textOutline,
	THUMB_EDGE,
	watermarkedCopies,
	type MarkSettings
} from './watermark-render.ts';

const GREY = { r: 100, g: 110, b: 120 };
const photo = (width = 1600, height = 1067) =>
	sharp({ create: { width, height, channels: 3, background: GREY } })
		.jpeg({ quality: 95 })
		.toBuffer();

/** The average colour of a square of a JPEG. */
async function average(jpeg: Buffer, left: number, top: number, size: number) {
	const { data } = await sharp(jpeg)
		.extract({ left, top, width: size, height: size })
		.raw()
		.toBuffer({ resolveWithObject: true });
	const sum = [0, 0, 0];
	for (let i = 0; i < data.length; i += 3) for (let c = 0; c < 3; c++) sum[c] += data[i + c];
	const n = data.length / 3;
	return { r: sum[0] / n, g: sum[1] / n, b: sum[2] / n };
}

const brightness = (c: { r: number; g: number; b: number }) => (c.r + c.g + c.b) / 3;
const text = (extra: Partial<MarkSettings> = {}): MarkSettings => ({
	kind: 'text',
	text: '© Harbour Light',
	colour: '#ffffff',
	position: 'bottom-right',
	size: 40,
	opacity: 100,
	...extra
});

describe('watermark text', () => {
	it('opens every library font and finds the characters each can draw', async () => {
		for (const name of LIBRARY_FONTS) {
			const fonts = openFonts(await libraryFontFiles(name));
			expect(fonts, name).toHaveLength(2);
			expect(missingCharacters(fonts, '© Zoë & Łukasz 2026'), name).toEqual([]);
		}
		const inter = openFonts(await libraryFontFiles('Inter'));
		expect(missingCharacters(inter, 'Photo 写真 写')).toEqual(['写', '真']);
	});

	it('turns text into outlines exactly as wide as asked', async () => {
		const fonts = openFonts(await libraryFontFiles('Playfair Display'));
		const outline = textOutline(fonts, 'Zoë Łukasz', 640);
		expect(outline.width).toBe(640);
		expect(outline.height).toBeGreaterThan(80);
		expect(outline.height).toBeLessThan(200);
		expect(outline.d).toMatch(/^M[\d. ]+/);
		expect(outline.d).not.toMatch(/NaN|Infinity/);
	});
});

describe('placing a watermark', () => {
	const box = { width: 1000, height: 600 };
	const mark = { width: 200, height: 50 };
	it('keeps a margin from the edges and centres in the middle', () => {
		expect(placement('top-left', box, mark)).toEqual({ left: 18, top: 18 });
		expect(placement('bottom-right', box, mark)).toEqual({ left: 782, top: 532 });
		expect(placement('centre', box, mark)).toEqual({ left: 400, top: 275 });
		expect(placement('top', box, mark)).toEqual({ left: 400, top: 18 });
		expect(placement('left', box, mark)).toEqual({ left: 18, top: 275 });
	});
});

describe('watermarked copies', () => {
	it('draws text where asked, keeps the size, and makes a matching thumbnail', async () => {
		const fonts = await libraryFontFiles('Inter');
		const copies = await watermarkedCopies(await photo(), text(), { fonts });
		const meta = await sharp(copies.preview).metadata();
		expect([meta.width, meta.height, meta.format]).toEqual([1600, 1067, 'jpeg']);
		expect(meta.exif).toBeUndefined();
		const thumb = await sharp(copies.thumb).metadata();
		expect([thumb.width, thumb.height]).toEqual([THUMB_EDGE, 534]);

		// The bottom-right corner, where the text is, is lighter; the top-left is untouched.
		const plain = brightness(GREY);
		const corner = brightness(await average(copies.preview, 1000, 960, 100));
		expect(corner).toBeGreaterThan(plain + 10);
		expect(Math.abs(brightness(await average(copies.preview, 20, 20, 200)) - plain)).toBeLessThan(
			3
		);
	});

	it('is fainter at lower opacity', async () => {
		const fonts = await libraryFontFiles('Inter');
		const strong = await watermarkedCopies(await photo(), text({ position: 'centre' }), { fonts });
		const faint = await watermarkedCopies(
			await photo(),
			text({ position: 'centre', opacity: 20 }),
			{
				fonts
			}
		);
		const at = (jpeg: Buffer) => average(jpeg, 560, 505, 400).then(brightness);
		expect(await at(strong.preview)).toBeGreaterThan((await at(faint.preview)) + 4);
		expect(await at(faint.preview)).toBeGreaterThan(brightness(GREY) + 1);
	});

	it('repeats a tiled mark across the photo', async () => {
		const fonts = await libraryFontFiles('Inter');
		const copies = await watermarkedCopies(await photo(), text({ position: 'tiled', size: 15 }), {
			fonts
		});
		const plain = brightness(GREY);
		// Each quarter of the photo has some of the mark in it.
		for (const [left, top] of [
			[0, 0],
			[800, 0],
			[0, 533],
			[800, 533]
		]) {
			expect(brightness(await average(copies.preview, left, top, 530))).toBeGreaterThan(plain + 2);
		}
	});

	it('draws a logo at its opacity, never taller than half the photo', async () => {
		const logo = await sharp({
			create: { width: 400, height: 400, channels: 4, background: { r: 255, g: 0, b: 0, alpha: 1 } }
		})
			.png()
			.toBuffer();
		const settings: MarkSettings = { kind: 'logo', position: 'top-left', size: 50, opacity: 50 };
		const copies = await watermarkedCopies(await photo(1600, 800), settings, { logo });
		// 50% of 1600 is 800 wide, but a square that wide would be taller than 400, so 400.
		const inside = await average(copies.preview, 100, 100, 100);
		expect(inside.r).toBeGreaterThan(160);
		expect(inside.r).toBeLessThan(200);
		expect(inside.g).toBeLessThan(80);
		const outside = await average(copies.preview, 500, 100, 50);
		expect(Math.abs(outside.r - GREY.r)).toBeLessThan(4);
	});
});

import { describe, expect, it } from 'vitest';
import { checkLogo, LOGO_MAX_BYTES, logoPath } from './logo.ts';

// Hand-built file headers: only the bytes the checks read.
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const png = (w: number, h: number) =>
	new Uint8Array([
		0x89,
		0x50,
		0x4e,
		0x47,
		0x0d,
		0x0a,
		0x1a,
		0x0a,
		0,
		0,
		0,
		13,
		...[...'IHDR'].map((c) => c.charCodeAt(0)),
		...be32(w),
		...be32(h),
		8,
		6,
		0,
		0,
		0
	]);
const jpeg = (w: number, h: number) =>
	new Uint8Array([
		0xff,
		0xd8,
		0xff,
		0xe0,
		0,
		16,
		...new Array<number>(14).fill(0),
		0xff,
		0xc0,
		0,
		17,
		8,
		h >> 8,
		h & 255,
		w >> 8,
		w & 255,
		3,
		...new Array<number>(9).fill(0)
	]);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const le24 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255];
const webpX = (w: number, h: number) =>
	new Uint8Array([
		...ascii('RIFF'),
		30,
		0,
		0,
		0,
		...ascii('WEBP'),
		...ascii('VP8X'),
		10,
		0,
		0,
		0,
		0x10,
		0,
		0,
		0,
		...le24(w - 1),
		...le24(h - 1),
		0,
		0
	]);
const webpLossless = (w: number, h: number) => {
	const bits = (w - 1) | ((h - 1) << 14);
	return new Uint8Array([
		...ascii('RIFF'),
		30,
		0,
		0,
		0,
		...ascii('WEBP'),
		...ascii('VP8L'),
		10,
		0,
		0,
		0,
		0x2f,
		bits & 255,
		(bits >> 8) & 255,
		(bits >> 16) & 255,
		(bits >>> 24) & 255,
		0,
		0,
		0,
		0,
		0
	]);
};

describe('logo checks', () => {
	it('reads the type and size from PNG, JPEG and WebP headers', () => {
		expect(checkLogo(png(800, 300))).toEqual({
			type: 'image/png',
			ext: 'png',
			width: 800,
			height: 300
		});
		expect(checkLogo(jpeg(640, 200))).toEqual({
			type: 'image/jpeg',
			ext: 'jpg',
			width: 640,
			height: 200
		});
		expect(checkLogo(webpX(800, 400))).toEqual({
			type: 'image/webp',
			ext: 'webp',
			width: 800,
			height: 400
		});
		expect(checkLogo(webpLossless(321, 99))).toMatchObject({ width: 321, height: 99 });
	});

	it('refuses SVG, HTML, GIF and anything else', () => {
		const text = (s: string) => new TextEncoder().encode(s);
		for (const bytes of [
			text('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
			text('<!doctype html><script>alert(1)</script>'),
			text('GIF89a\x10\x00\x10\x00'),
			new Uint8Array(0)
		])
			expect(checkLogo(bytes)).toEqual({ problem: 'not_an_image' });
	});

	it('refuses tiny, huge and oversized files', () => {
		expect(checkLogo(png(8, 8))).toEqual({ problem: 'wrong_dimensions' });
		expect(checkLogo(png(5000, 100))).toEqual({ problem: 'wrong_dimensions' });
		const big = new Uint8Array(LOGO_MAX_BYTES + 1);
		big.set(png(100, 100));
		expect(checkLogo(big)).toEqual({ problem: 'too_large' });
	});

	it('serves a logo at its public address', () => {
		expect(logoPath('p'.repeat(25) + '/brand/logo-abc.webp')).toBe(
			`/brand/${'p'.repeat(25)}/logo-abc.webp`
		);
	});
});

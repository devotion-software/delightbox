import { describe, expect, it } from 'vitest';
import { fontFaces, fontPreloads, fontStack, uploadedFontFaces } from '../design/fonts.ts';
import { checkFont, FONT_MAX_BYTES } from './font-file.ts';

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const be16 = (n: number) => [n >> 8, n & 255];
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

/** An sfnt header (TrueType or OpenType) with `tables` table records, padded to `size`. */
function sfnt(tag: string | number[], tables = 4, size = 1024) {
	const b = new Uint8Array(size);
	b.set([...(typeof tag === 'string' ? ascii(tag) : tag), ...be16(tables)]);
	return b;
}
/** A WOFF or WOFF2 header: signature, flavour, total length, table count. */
function woff(sig: 'wOFF' | 'wOF2', size = 1024, length = size, flavour = 'OTTO') {
	const b = new Uint8Array(size);
	b.set([...ascii(sig), ...ascii(flavour), ...be32(length), ...be16(6)]);
	return b;
}

describe('font file checks', () => {
	it('reads the format from the file', () => {
		expect(checkFont(woff('wOF2'))).toEqual({ format: 'woff2' });
		expect(checkFont(woff('wOFF', 2000, 2000, '\x00\x01\x00\x00'))).toEqual({ format: 'woff' });
		expect(checkFont(sfnt([0, 1, 0, 0]))).toEqual({ format: 'ttf' });
		expect(checkFont(sfnt('true'))).toEqual({ format: 'ttf' });
		expect(checkFont(sfnt('OTTO'))).toEqual({ format: 'otf' });
	});

	it('refuses other files and broken headers', () => {
		const text = new TextEncoder().encode('<svg><script>alert(1)</script></svg>'.padEnd(600));
		expect(checkFont(text)).toEqual({ problem: 'not_a_font' });
		expect(checkFont(woff('wOF2', 1024, 999))).toEqual({ problem: 'not_a_font' });
		expect(checkFont(woff('wOF2', 1024, 1024, 'evil'))).toEqual({ problem: 'not_a_font' });
		expect(checkFont(sfnt('ttcf'))).toEqual({ problem: 'not_a_font' });
		expect(checkFont(sfnt('OTTO', 0))).toEqual({ problem: 'not_a_font' });
		expect(checkFont(sfnt('OTTO', 4, 40))).toEqual({ problem: 'not_a_font' });
		expect(checkFont(sfnt('OTTO', 4, FONT_MAX_BYTES + 1))).toEqual({ problem: 'too_large' });
	});
});

describe('uploaded fonts in designs', () => {
	const id = 'abcdefghijklmnopqrstuvwxy';
	const ref = `upload:${id}`;
	const url = `/brand/${'p'.repeat(25)}/font-${'f'.repeat(16)}.woff2`;
	const uploads = { [ref]: { name: 'My "Font"}</style><script>', url, format: 'woff2' as const } };
	const design = { fonts: { heading: ref, body: 'Inter' } };

	it('uses a family name made from the ID, never the font name', () => {
		expect(fontStack(ref, uploads)).toBe(
			`"U${id}", system-ui, -apple-system, "Segoe UI", sans-serif`
		);
		const css = fontFaces(design, uploads) + uploadedFontFaces(uploads);
		expect(css).toContain(`font-family:"U${id}"`);
		expect(css).toContain(`src:url(${url}) format("woff2")`);
		expect(css).not.toContain('My');
		expect(css).not.toContain('<');
		expect(fontPreloads(design, uploads)[0]).toEqual({ href: url, type: 'font/woff2' });
	});

	it('falls back for missing fonts and addresses it did not make', () => {
		expect(fontStack(ref)).toMatch(/^system-ui/);
		const forged = { [ref]: { ...uploads[ref], url: 'https://evil.example/x.woff2' } };
		expect(fontStack(ref, forged)).toMatch(/^system-ui/);
		expect(fontFaces(design, forged)).not.toContain('evil');
		expect(uploadedFontFaces({ 'upload:../x': uploads[ref] })).toBe('');
	});
});

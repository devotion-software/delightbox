import { describe, expect, it } from 'vitest';
import { contrast, contrastWarnings, derivedColours, mix, textOn } from './colour.ts';
import { designVars } from './css.ts';
import { fontFaces, fontStack } from './fonts.ts';
import { columnsFor, justifiedRows, masonryColumns, rowHeightFor } from './grid.ts';
import { STARTING_POINTS, startingDesign } from './starting-points.ts';

describe('colours', () => {
	it('measures contrast as WCAG does', () => {
		expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 5);
		expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
		expect(contrast('#123456', '#123456')).toBe(1);
	});
	it('mixes and picks readable button text', () => {
		expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
		expect(textOn('#161616')).toBe('#ffffff');
		expect(textOn('#f2f2f0')).toBe('#161616');
		expect(textOn('#d9a77a')).toBe('#161616');
	});
	it('warns below 4.5:1 for text and 3:1 for the accent', () => {
		expect(contrastWarnings({ background: '#ffffff', text: '#161616', accent: '#161616' })).toEqual(
			[]
		);
		expect(contrastWarnings({ background: '#ffffff', text: '#999999', accent: '#dddddd' })).toEqual(
			['text', 'accent']
		);
	});
	it('keeps muted text readable on every starting point', () => {
		for (const p of STARTING_POINTS) {
			const { colors } = startingDesign(p);
			const { muted } = derivedColours(colors);
			expect(contrast(muted, colors.background)).toBeGreaterThanOrEqual(4.5);
			expect(muted).not.toBe(colors.text);
		}
	});
});

describe('fonts', () => {
	it('declares only the fonts a design uses, from our own table', () => {
		const css = fontFaces(startingDesign('editorial'));
		expect(css).toContain('"Cormorant Garamond DB"');
		expect(css).toContain('"Inter DB"');
		expect(css).not.toContain('Manrope');
		expect(css.match(/@font-face/g)).toHaveLength(4);
		expect(fontFaces(startingDesign('cinematic')).match(/@font-face/g)).toHaveLength(2);
	});
	it('falls back for fonts it does not have', () => {
		expect(fontStack('upload:abcdefghijklmnopqrstuvwxy')).toMatch(/^system-ui/);
		expect(fontStack('Inter')).toMatch(/^"Inter DB", system-ui/);
	});
});

describe('design as CSS', () => {
	it('turns a design into custom properties', () => {
		const vars = designVars(startingDesign('studio'));
		expect(vars['--g-bg']).toBe('#ffffff');
		expect(vars['--g-on-accent']).toBe('#ffffff');
		expect(vars['--g-gap']).toBe('8px');
		expect(vars['--g-heading']).toMatch(/^"Space Grotesk DB"/);
		for (const v of Object.values(vars)) expect(v).not.toMatch(/[;{}<>]/);
	});
});

describe('photo layouts', () => {
	const portrait = { width: 4, height: 5 };
	const landscape = { width: 3, height: 2 };
	const square = { width: 1, height: 1 };

	it('uses fewer columns on small screens', () => {
		expect([
			columnsFor(4, 390),
			columnsFor(4, 800),
			columnsFor(4, 1200),
			columnsFor(1, 390)
		]).toEqual([2, 3, 4, 1]);
		expect(rowHeightFor(320, 390)).toBe(192);
		expect(rowHeightFor(120, 390)).toBe(100);
	});

	it('puts each photo in the shortest column, leftmost on a tie', () => {
		expect(masonryColumns([portrait, landscape, square, landscape, portrait], 3)).toEqual([
			[0],
			[1, 3],
			[2, 4]
		]);
		expect(masonryColumns([square, square, square], 1)).toEqual([[0, 1, 2]]);
	});

	it('fills justified rows to the full width without cropping', () => {
		const rows = justifiedRows(
			[portrait, landscape, square, landscape, portrait, square],
			1000,
			300,
			10
		);
		const widthOf = (
			r: { items: number[]; height: number },
			photos = [portrait, landscape, square, landscape, portrait, square]
		) =>
			r.items.reduce((sum, i) => sum + (photos[i].width / photos[i].height) * r.height, 0) +
			10 * (r.items.length - 1);
		for (const r of rows.slice(0, -1)) {
			expect(r.height).toBeLessThanOrEqual(300);
			expect(widthOf(r)).toBeCloseTo(1000, 6);
		}
		expect(rows.flatMap((r) => r.items)).toEqual([0, 1, 2, 3, 4, 5]);
		const last = rows.at(-1)!;
		expect(last.height).toBeLessThanOrEqual(300);
	});

	it('does not stretch a short last row', () => {
		expect(justifiedRows([square], 1000, 200, 8)).toEqual([{ items: [0], height: 200 }]);
	});
});

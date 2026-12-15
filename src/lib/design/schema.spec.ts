import { describe, expect, it } from 'vitest';
import { parseDesign } from './schema.ts';
import { STARTING_POINTS, startingDesign } from './starting-points.ts';

const base = () => startingDesign('editorial');

describe('gallery design', () => {
	it.each(STARTING_POINTS)('accepts the %s starting point', (point) => {
		expect(() => parseDesign(startingDesign(point))).not.toThrow();
	});

	it('gives each caller its own copy', () => {
		const a = startingDesign('studio');
		a.colors.background = '#000000';
		expect(startingDesign('studio').colors.background).toBe('#ffffff');
	});

	it('matches the owner decisions for starting points', () => {
		expect(startingDesign('editorial').blocks.find((b) => b.type === 'cover')?.visible).toBe(true);
		expect(startingDesign('studio').colors.background).toBe('#ffffff');
		expect(startingDesign('cinematic').colors.background).toBe('#121212');
	});

	it.each([
		['titleSize', 19],
		['titleSize', 81],
		['columns', 0],
		['columns', 6],
		['gap', 33],
		['radius', -1],
		['photoHeight', 99],
		['coverHeight', 481],
		['columns', 2.5]
	])('rejects %s = %s', (key, value) => {
		expect(() => parseDesign({ ...base(), [key]: value })).toThrow();
	});

	it.each(['red', '#fff', '#ffffff; background: url(https://evil.example)', 'var(--x)', '#gggggg'])(
		'rejects colour %j',
		(colour) => {
			const d = base();
			d.colors.accent = colour;
			expect(() => parseDesign(d)).toThrow();
		}
	);

	it.each(['Comic Sans', "Inter'; } body { display:none", 'upload:../../etc', 'upload:ABC'])(
		'rejects font %j',
		(font) => {
			const d = base();
			(d.fonts as { heading: string }).heading = font;
			expect(() => parseDesign(d)).toThrow();
		}
	);

	it('accepts an uploaded font reference', () => {
		const d = base();
		(d.fonts as { heading: string }).heading = 'upload:' + 'a'.repeat(25);
		expect(() => parseDesign(d)).not.toThrow();
	});

	it('rejects unknown fields, so nothing extra (like custom CSS) can be stored', () => {
		expect(() => parseDesign({ ...base(), customCss: 'body{}' })).toThrow();
		const d = base() as unknown as { colors: Record<string, string> };
		d.colors.link = '#000000';
		expect(() => parseDesign(d)).toThrow();
	});

	it('requires every block exactly once', () => {
		const d = base();
		expect(() => parseDesign({ ...d, blocks: d.blocks.slice(1) })).toThrow();
		expect(() => parseDesign({ ...d, blocks: [...d.blocks.slice(1), d.blocks[1]] })).toThrow();
	});

	it('accepts blocks in any order and hidden', () => {
		const d = base();
		d.blocks.reverse();
		d.blocks[0].visible = false;
		expect(() => parseDesign(d)).not.toThrow();
	});

	it('limits the welcome message length', () => {
		expect(() => parseDesign({ ...base(), welcomeMessage: 'x'.repeat(1001) })).toThrow();
	});
});

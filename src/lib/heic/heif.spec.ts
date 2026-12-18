import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { codecString, HeifError, isHeic, readHeic } from './heif.ts';

// Real HEIC files made by macOS (`sips -s format heic`), as iPhones make them: a picture of
// four coloured quarters, 1200 × 800 in a grid of 512-pixel tiles, and 300 × 200 in one.
const file = (name: string) =>
	new Uint8Array(readFileSync(new URL(`./test-files/${name}`, import.meta.url)));

/**
 * A copy with its `irot` set, and optionally its `pixi` (listed before `irot`) turned into an
 * `imir` of the same size, so no property moves.
 */
function turned(name: string, quarterTurns: number, mirrorAxis?: number) {
	const b = file(name).slice();
	const text = new TextDecoder('latin1').decode(b);
	b[text.indexOf('irot') + 4] = quarterTurns;
	if (mirrorAxis !== undefined) {
		const at = text.indexOf('pixi');
		b.set([...new TextEncoder().encode('imir'), mirrorAxis, 0, 0, 0, 0, 0, 0, 0], at);
	}
	return b;
}

describe('HEIC structure', () => {
	it('recognises HEIC, not AVIF or JPEG', () => {
		expect(isHeic(file('grid.heic').subarray(0, 64))).toBe(true);
		const avif = new Uint8Array([0, 0, 0, 20, ...new TextEncoder().encode('ftypavif\0\0\0\0mif1')]);
		expect(isHeic(avif)).toBe(false);
		expect(isHeic(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(false);
	});

	it('reads a grid of tiles', () => {
		const p = readHeic(file('grid.heic'));
		expect(p).toMatchObject({ width: 1200, height: 800, columns: 3, rows: 2, orientation: 1 });
		expect(p.tiles).toHaveLength(6);
		expect(p.configs).toHaveLength(1);
		expect(p.configs[0]).toMatchObject({ width: 512, height: 512 });
		// Main Still Picture, as Apple writes it.
		expect(p.configs[0].codec).toBe('hvc1.3.E.L90.B0');
		// Each tile is length-prefixed NAL units (4-byte lengths here) that fill it exactly.
		const lengthSize = (p.configs[0].description[21] & 3) + 1;
		for (const tile of p.tiles) {
			let at = 0;
			while (at < tile.data.length) {
				let n = 0;
				for (let i = 0; i < lengthSize; i++) n = n * 256 + tile.data[at + i];
				at += lengthSize + n;
			}
			expect(at).toBe(tile.data.length);
		}
	});

	it('reads a picture of one tile', () => {
		const p = readHeic(file('small.heic'));
		expect(p).toMatchObject({ width: 300, height: 200, columns: 1, rows: 1, orientation: 1 });
		expect(p.tiles).toHaveLength(1);
	});

	it('turns as the file says, mirrors included', () => {
		expect(readHeic(turned('grid.heic', 1)).orientation).toBe(8);
		expect(readHeic(turned('grid.heic', 2)).orientation).toBe(3);
		expect(readHeic(turned('grid.heic', 3)).orientation).toBe(6);
		expect(readHeic(turned('grid.heic', 0, 0)).orientation).toBe(2);
		expect(readHeic(turned('grid.heic', 0, 1)).orientation).toBe(4);
		// Left and right swapped, then a quarter turn anticlockwise: a transpose.
		expect(readHeic(turned('grid.heic', 1, 0)).orientation).toBe(5);
		expect(readHeic(turned('grid.heic', 3, 0)).orientation).toBe(7);
	});

	it('refuses what it cannot show', () => {
		expect(() => readHeic(new Uint8Array(100))).toThrow(HeifError);
		const cut = file('grid.heic').subarray(0, 1500);
		expect(() => readHeic(cut)).toThrow(HeifError);
	});

	it('refuses malformed item locations quickly, without huge allocations', () => {
		// From the step 5 review: 2000 items, each claiming 65,535 extents of zero-sized fields.
		const box = (type: string, body: number[]) => {
			const n = body.length + 8;
			return [
				n >>> 24,
				(n >>> 16) & 255,
				(n >>> 8) & 255,
				n & 255,
				...[...type].map((c) => c.charCodeAt(0)),
				...body
			];
		};
		const items = 2000;
		const iloc = [1, 0, 0, 0, 0, 0, items >> 8, items & 255];
		for (let i = 0; i < items; i++) iloc.push(0, 1, 0, 1, 0, 0, 0xff, 0xff);
		const meta = box('meta', [
			0,
			0,
			0,
			0,
			...box('pitm', [0, 0, 0, 0, 0, 1]),
			...box('iinf', [0, 0, 0, 0, 0, 0]),
			...box('iloc', iloc)
		]);
		const file = new Uint8Array([
			...box('ftyp', [...[...'heic'].map((c) => c.charCodeAt(0)), 0, 0, 0, 0]),
			...meta
		]);
		const started = Date.now();
		expect(() => readHeic(file)).toThrow(HeifError);
		expect(Date.now() - started).toBeLessThan(200);
	});

	it('writes codec strings as the standard does', () => {
		// Main profile, compatibility flags 0x60000000, progressive and frame-only flags (0x90),
		// level 3.1 (93): "hvc1.1.6.L93.90".
		const hvcC = new Uint8Array(23);
		hvcC[0] = 1;
		hvcC[1] = 0x01;
		hvcC.set([0x60, 0, 0, 0], 2);
		hvcC[6] = 0x90;
		hvcC[12] = 93;
		expect(codecString(hvcC)).toBe('hvc1.1.6.L93.90');
		// High tier, Main 10, no constraint flags.
		hvcC[1] = 0x22;
		hvcC.set([0x20, 0, 0, 0], 2);
		hvcC[6] = 0;
		hvcC[12] = 153;
		expect(codecString(hvcC)).toBe('hvc1.2.4.H153');
	});
});

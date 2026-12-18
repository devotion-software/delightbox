import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { ICON_SIDE, makeIcon } from './icon.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const png = async (width: number, height: number) =>
	new Uint8Array(
		await sharp({ create: { width, height, channels: 4, background: '#c00' } })
			.png()
			.toBuffer()
	);

describe('gallery icons (always a 256px square PNG)', () => {
	it('fits a wide image in a transparent square, keeping its shape', async () => {
		const out = await makeIcon(await png(600, 300));
		if ('problem' in out) throw new Error(out.problem);
		const { data, info } = await sharp(out).raw().toBuffer({ resolveWithObject: true });
		expect([info.width, info.height, info.channels]).toEqual([ICON_SIDE, ICON_SIDE, 4]);
		const alphaAt = (x: number, y: number) => data[(y * info.width + x) * 4 + 3];
		expect(alphaAt(128, 5)).toBe(0); // above the picture: transparent
		expect(alphaAt(128, 128)).toBe(255);
	});

	it('draws an SVG on the server; the SVG itself is not kept', async () => {
		const out = await makeIcon(
			enc(
				'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="8"/></svg>'
			)
		);
		if ('problem' in out) throw new Error(out.problem);
		expect((await sharp(out).metadata()).format).toBe('png');
	});

	it('refuses linked SVGs, tiny images, non-images and large files', async () => {
		expect(
			await makeIcon(
				enc('<svg xmlns="http://www.w3.org/2000/svg"><image href="https://x.example/a.png"/></svg>')
			)
		).toEqual({ problem: 'svg_links' });
		expect(await makeIcon(await png(16, 16))).toEqual({ problem: 'too_small' });
		expect(await makeIcon(enc('hello'))).toEqual({ problem: 'not_an_image' });
		expect(await makeIcon(new Uint8Array(600 * 1024))).toEqual({ problem: 'too_large' });
	});
});

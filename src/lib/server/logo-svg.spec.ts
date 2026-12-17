import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { looksLikeSvg, svgRefusal, svgToLogo } from './logo-svg.ts';

const enc = (s: string) => new TextEncoder().encode(s);
const svg = (attrs: string, body = '<rect width="100%" height="100%" fill="#c00"/>') =>
	`<svg xmlns="http://www.w3.org/2000/svg" ${attrs}>${body}</svg>`;

describe('SVG logos (drawn into a PNG; the SVG is never kept)', () => {
	it('recognises an SVG from its bytes', () => {
		expect(looksLikeSvg(enc(svg('width="10" height="10"')))).toBe(true);
		expect(looksLikeSvg(enc(`\uFEFF<?xml version="1.0"?>\n<!-- logo -->\n${svg('')}`))).toBe(true);
		expect(looksLikeSvg(enc('<html><svg></svg></html>'))).toBe(false);
		expect(looksLikeSvg(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
	});

	it('refuses links to other files, entities and XInclude', () => {
		expect(svgRefusal(svg('', '<image href="https://evil.example/x.png"/>'))).toBe(true);
		expect(svgRefusal(svg('', '<image xlink:href="file:///etc/passwd"/>'))).toBe(true);
		expect(svgRefusal(svg('', '<image href="/etc/passwd"/>'))).toBe(true);
		expect(svgRefusal(svg('', '<style>rect{fill:url(https://x.example/a)}</style>'))).toBe(true);
		expect(svgRefusal(svg('', "<style>@import 'https://x.example/a.css';</style>"))).toBe(true);
		expect(svgRefusal(`<!DOCTYPE svg [<!ENTITY a "aaaa">]>${svg('')}`)).toBe(true);
		expect(
			svgRefusal(svg('xmlns:xi="http://www.w3.org/2001/XInclude"', '<xi:include href="#a"/>'))
		).toBe(true);
		// Inside the SVG itself, and embedded images, are fine.
		expect(svgRefusal(svg('', '<use href="#a"/><rect fill="url(#g)"/>'))).toBe(false);
		expect(svgRefusal(svg('', '<image href="data:image/png;base64,iVBORw0KGgo="/>'))).toBe(false);
		expect(svgRefusal(svg('', '<image href="data:image/svg+xml;base64,PHN2Zz4="/>'))).toBe(true);
	});

	it('draws a wide SVG into a PNG that fits 800 × 400, keeping transparency', async () => {
		const out = await svgToLogo(
			enc(svg('viewBox="0 0 200 50"', '<circle cx="25" cy="25" r="20"/>'))
		);
		if ('problem' in out) throw new Error(out.problem);
		expect(out.file).toMatchObject({ type: 'image/png', ext: 'png', width: 800, height: 200 });
		const meta = await sharp(out.bytes).metadata();
		expect(meta).toMatchObject({ format: 'png', width: 800, height: 200, hasAlpha: true });
	});

	it('fits a tall SVG by its height, and scales a tiny one up', async () => {
		const out = await svgToLogo(enc(svg('width="10" height="40"')));
		if ('problem' in out) throw new Error(out.problem);
		expect(out.file).toMatchObject({ width: 100, height: 400 });
	});

	it('refuses, without drawing it, an SVG that would need an enormous canvas', async () => {
		const started = Date.now();
		expect(await svgToLogo(enc(svg('width="10000000" height="10000000"')))).toEqual({
			problem: 'not_an_image'
		});
		expect(Date.now() - started).toBeLessThan(2000);
	});

	it('refuses broken SVG and SVG with links', async () => {
		expect(await svgToLogo(enc('<svg xmlns="http://www.w3.org/2000/svg"'))).toEqual({
			problem: 'not_an_image'
		});
		expect(
			await svgToLogo(enc(svg('width="10" height="10"', '<image href="https://x.example/a"/>')))
		).toEqual({ problem: 'svg_links' });
	});
});

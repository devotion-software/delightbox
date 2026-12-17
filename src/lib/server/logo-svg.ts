import sharp from 'sharp';
import { checkLogo, type LogoFile, type LogoProblem } from './logo.ts';

// SVG logos (owner, Duet task): an SVG can carry scripts and links (CLAUDE.md rule 5), so it is
// never stored or served. It is drawn here, on the server, into a PNG of the same size the web
// app makes from other images (at most 800 × 400), and only the PNG is kept. sharp draws SVG
// with librsvg, which runs no scripts and, given bytes rather than a file, loads nothing from
// disk; references to other files are refused anyway, before drawing.

/** The same box the web app fits other logos into (src/lib/branding/resize-logo.ts). */
const BOX = { width: 800, height: 400 };
/** librsvg draws at a size from the SVG's own units: never let one ask for a huge canvas. */
const MAX_DRAWN_PIXELS = 4000 * 4000;

/** Whether the bytes are an SVG document (checked from the bytes, not the declared type). */
export function looksLikeSvg(bytes: Uint8Array): boolean {
	const head = new TextDecoder().decode(bytes.subarray(0, 1024)).replace(/^\uFEFF/, '');
	return /^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(head);
}

/**
 * Anything that would make the drawing depend on another file or on XML features we have no
 * use for: DOCTYPEs and entities (expansion attacks), XInclude, and links, CSS `url()` or
 * `@import` pointing anywhere but inside the SVG itself or at an embedded data: image.
 */
export function svgRefusal(text: string): boolean {
	if (/<!DOCTYPE|<!ENTITY|xinclude|<xi:/i.test(text)) return true;
	const local = (value: string) => /^\s*(#|data:image\/(png|jpeg|gif|webp);)/i.test(value);
	for (const m of text.matchAll(/\b(?:xlink:)?(?:href|src)\s*=\s*(["'])(.*?)\1/gis))
		if (!local(m[2])) return true;
	for (const m of text.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gis)) if (!local(m[2])) return true;
	return /@import/i.test(text);
}

export type PreparedLogo = { bytes: Uint8Array; file: LogoFile };

/** An SVG drawn into a PNG that fits 800 × 400, or why it cannot be. */
export async function svgToLogo(
	bytes: Uint8Array
): Promise<PreparedLogo | { problem: LogoProblem }> {
	if (svgRefusal(new TextDecoder().decode(bytes))) return { problem: 'svg_links' };
	try {
		// Its size at the default 72 dpi, from width/height or the viewBox. Only the header is read.
		const meta = await sharp(bytes, { limitInputPixels: false }).metadata();
		if (meta.format !== 'svg' || !meta.width || !meta.height) return { problem: 'not_an_image' };
		const scale = Math.min(BOX.width / meta.width, BOX.height / meta.height);
		const density = Math.min(100_000, Math.max(1, 72 * scale));
		const png = await sharp(bytes, {
			density,
			limitInputPixels: MAX_DRAWN_PIXELS,
			failOn: 'error'
		})
			.resize({ ...BOX, fit: 'inside', withoutEnlargement: true })
			.png({ compressionLevel: 9 })
			.toBuffer();
		const out = new Uint8Array(png);
		const file = checkLogo(out);
		if ('problem' in file) return file;
		return { bytes: out, file };
	} catch {
		return { problem: 'not_an_image' };
	}
}

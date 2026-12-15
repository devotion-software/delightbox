import { create, type Font } from 'fontkit';
import sharp, { type OverlayOptions } from 'sharp';
import type { WATERMARK_POSITIONS } from './data/schema.ts';

// Draws watermarks onto photos (step 19). Text becomes outlines (SVG paths) from the font
// file with fontkit, so the server needs no system fonts and every container draws it the
// same; sharp rasterises the outlines and composites them. Copies are made from the clean
// preview (2560 px), and the thumbnail from the watermarked preview, so both match.

export type Position = (typeof WATERMARK_POSITIONS)[number];

export type MarkSettings = ({ kind: 'text'; text: string; colour: string } | { kind: 'logo' }) & {
	position: Position;
	/** Width, as a percentage of the photo's width. */
	size: number;
	/** 10 to 100. */
	opacity: number;
};

/** The font files to draw text with, tried in order for each character; or the logo's bytes. */
export type MarkAssets =
	{ fonts: Uint8Array[]; logo?: never } | { logo: Uint8Array; fonts?: never };

/** Thumbnails are this size on the long edge, as the browser makes them (upload/prepare.ts). */
export const THUMB_EDGE = 800;
/** The gap from the photo's edge, as a share of its shorter side. */
const MARGIN = 0.03;
/** A mark is never taller than this share of the photo. */
const MAX_HEIGHT = 0.5;

const COMMANDS: Record<string, string> = {
	moveTo: 'M',
	lineTo: 'L',
	quadraticCurveTo: 'Q',
	bezierCurveTo: 'C',
	closePath: 'Z'
};

export function openFonts(files: Uint8Array[]): Font[] {
	return files.map((bytes) => {
		const font = create(Buffer.from(bytes));
		if (!('layout' in font)) throw new Error('A font collection is not supported');
		return font;
	});
}

/** Characters none of the fonts can draw (spaces always can). */
export function missingCharacters(fonts: Font[], text: string) {
	const missing = new Set<string>();
	for (const ch of text) {
		if (/\s/.test(ch)) continue;
		if (!fonts.some((f) => f.hasGlyphForCodePoint(ch.codePointAt(0)!))) missing.add(ch);
	}
	return [...missing];
}

/** Runs of characters drawn with the same font (the first that has each character). */
function runs(fonts: Font[], text: string) {
	const out: { font: Font; text: string }[] = [];
	for (const ch of text) {
		const code = ch.codePointAt(0)!;
		const font = /\s/.test(ch)
			? (out.at(-1)?.font ?? fonts[0])
			: (fonts.find((f) => f.hasGlyphForCodePoint(code)) ?? fonts[0]);
		const last = out.at(-1);
		if (last && last.font === font) last.text += ch;
		else out.push({ font, text: ch });
	}
	return out;
}

/**
 * The text as one SVG path, `width` pixels wide, with its height. Coordinates are worked out
 * in ems so fonts with different units per em line up.
 */
export function textOutline(fonts: Font[], text: string, width: number) {
	const laid = runs(fonts, text).map((r) => ({ ...r, glyphs: r.font.layout(r.text) }));
	const ems = laid.reduce((n, r) => n + r.glyphs.advanceWidth / r.font.unitsPerEm, 0);
	if (ems <= 0) throw new Error('Nothing to draw');
	const ascent = Math.max(...laid.map((r) => r.font.ascent / r.font.unitsPerEm));
	const descent = Math.min(...laid.map((r) => r.font.descent / r.font.unitsPerEm));
	const px = width / ems; // pixels per em
	const parts: string[] = [];
	let x = 0; // ems
	for (const r of laid) {
		const unit = 1 / r.font.unitsPerEm;
		for (const [i, glyph] of r.glyphs.glyphs.entries()) {
			const pos = r.glyphs.positions[i];
			const gx = x + pos.xOffset * unit;
			const gy = pos.yOffset * unit;
			for (const c of glyph.path.commands) {
				const points: string[] = [];
				for (let k = 0; k < c.args.length; k += 2) {
					const sx = (gx + c.args[k] * unit) * px;
					const sy = (ascent - (gy + c.args[k + 1] * unit)) * px;
					points.push(`${sx.toFixed(2)} ${sy.toFixed(2)}`);
				}
				parts.push(COMMANDS[c.command] + points.join(' '));
			}
			x += pos.xAdvance * unit;
		}
	}
	return { d: parts.join(''), width, height: Math.ceil((ascent - descent) * px) };
}

/** The mark itself: a PNG with its opacity applied, sized for a photo `photoWidth` wide. */
export async function renderMark(
	settings: MarkSettings,
	assets: MarkAssets,
	photo: { width: number; height: number }
) {
	let width = Math.max(8, Math.round((photo.width * settings.size) / 100));
	const maxHeight = Math.round(photo.height * MAX_HEIGHT);
	const opacity = settings.opacity / 100;

	if (settings.kind === 'text') {
		const fonts = openFonts(assets.fonts ?? []);
		let outline = textOutline(fonts, settings.text, width);
		if (outline.height > maxHeight) {
			width = Math.max(8, Math.floor((width * maxHeight) / outline.height));
			outline = textOutline(fonts, settings.text, width);
		}
		const svg =
			`<svg xmlns="http://www.w3.org/2000/svg" width="${outline.width}" height="${outline.height}">` +
			`<path d="${outline.d}" fill="${settings.colour}" fill-opacity="${opacity}"/></svg>`;
		const png = await sharp(Buffer.from(svg)).png().toBuffer();
		return { png, width: outline.width, height: outline.height };
	}

	if (!assets.logo) throw new Error('A logo watermark needs the logo');
	const logo = sharp(assets.logo).autoOrient();
	const meta = await logo.metadata();
	const aspect = (meta.autoOrient?.height ?? meta.height) / (meta.autoOrient?.width ?? meta.width);
	if (width * aspect > maxHeight) width = Math.max(8, Math.floor(maxHeight / aspect));
	const { data, info } = await logo
		.resize({ width })
		.ensureAlpha()
		.raw()
		.toBuffer({ resolveWithObject: true });
	for (let i = 3; i < data.length; i += 4) data[i] = Math.round(data[i] * opacity);
	const png = await sharp(data, {
		raw: { width: info.width, height: info.height, channels: 4 }
	})
		.png()
		.toBuffer();
	return { png, width: info.width, height: info.height };
}

/** Where the mark's top-left corner goes for one of the nine positions. */
export function placement(
	position: Exclude<Position, 'tiled'>,
	photo: { width: number; height: number },
	mark: { width: number; height: number }
) {
	const margin = Math.round(Math.min(photo.width, photo.height) * MARGIN);
	const [row, col] = (
		{
			'top-left': [0, 0],
			top: [0, 1],
			'top-right': [0, 2],
			left: [1, 0],
			centre: [1, 1],
			right: [1, 2],
			'bottom-left': [2, 0],
			bottom: [2, 1],
			'bottom-right': [2, 2]
		} as const
	)[position];
	const at = (n: 0 | 1 | 2, room: number, size: number) =>
		Math.max(0, n === 0 ? margin : n === 1 ? Math.round((room - size) / 2) : room - size - margin);
	return { left: at(col, photo.width, mark.width), top: at(row, photo.height, mark.height) };
}

/**
 * The watermarked preview and thumbnail of one photo, as JPEGs without metadata, from its
 * clean preview.
 */
export async function watermarkedCopies(
	preview: Uint8Array,
	settings: MarkSettings,
	assets: MarkAssets
) {
	const base = sharp(preview, { failOn: 'error' }).autoOrient();
	const meta = await base.metadata();
	const photo = {
		width: meta.autoOrient?.width ?? meta.width,
		height: meta.autoOrient?.height ?? meta.height
	};
	const mark = await renderMark(settings, assets, photo);

	let layer: OverlayOptions;
	if (settings.position === 'tiled') {
		// Space the repeats out: half a mark across and a mark and a half down between them.
		const tile = await sharp(mark.png)
			.extend({
				top: 0,
				left: 0,
				right: Math.round(mark.width / 2),
				bottom: Math.round(mark.height * 1.5),
				background: { r: 0, g: 0, b: 0, alpha: 0 }
			})
			.png()
			.toBuffer();
		layer = { input: tile, tile: true, gravity: 'northwest' };
	} else {
		layer = { input: mark.png, ...placement(settings.position, photo, mark) };
	}

	const marked = await base.composite([layer]).jpeg({ quality: 85, mozjpeg: true }).toBuffer();
	const thumb = await sharp(marked)
		.resize({ width: THUMB_EDGE, height: THUMB_EDGE, fit: 'inside', withoutEnlargement: true })
		.jpeg({ quality: 80, mozjpeg: true })
		.toBuffer();
	return { preview: marked, thumb };
}

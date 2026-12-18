import sharp from 'sharp';
import { checkLogo, LOGO_MAX_BYTES } from './logo.ts';
import { looksLikeSvg, svgRefusal } from './logo-svg.ts';

// A photographer's own browser-tab icon for their galleries (owner, 18 Dec 2026). Whatever is
// uploaded (SVG, PNG, JPEG or WebP, up to 500 KB) is drawn on the server into one 256px square
// PNG, centred on a transparent background, and only that PNG is kept: like logos, an SVG is
// never stored or served (CLAUDE.md rule 5).

export const ICON_SIDE = 256;
export const ICON_MAX_BYTES = LOGO_MAX_BYTES;

export type IconProblem = 'too_large' | 'not_an_image' | 'too_small' | 'svg_links';

export const ICON_MESSAGES: Record<IconProblem, string> = {
	too_large: 'The icon must be 500 KB or smaller.',
	not_an_image: 'Use an SVG, PNG, JPEG or WebP image.',
	too_small: 'The icon must be at least 32 pixels on each side.',
	svg_links:
		'This SVG links to other files or uses features we cannot accept. Export it with everything embedded, or as a PNG.'
};

/** librsvg draws at a size from the SVG's own units: never let one ask for a huge canvas. */
const MAX_DRAWN_PIXELS = 4000 * 4000;

/** The 256px PNG to store, or why the upload cannot be one. */
export async function makeIcon(bytes: Uint8Array): Promise<Uint8Array | { problem: IconProblem }> {
	if (bytes.length > ICON_MAX_BYTES) return { problem: 'too_large' };
	const svg = looksLikeSvg(bytes);
	if (svg) {
		if (svgRefusal(new TextDecoder().decode(bytes))) return { problem: 'svg_links' };
	} else {
		const file = checkLogo(bytes);
		if ('problem' in file) return { problem: 'not_an_image' };
		if (Math.min(file.width, file.height) < 32) return { problem: 'too_small' };
	}
	try {
		let density: number | undefined;
		if (svg) {
			const meta = await sharp(bytes, { limitInputPixels: false }).metadata();
			if (meta.format !== 'svg' || !meta.width || !meta.height) return { problem: 'not_an_image' };
			// Drawn at about the size it is shown, so small SVGs come out sharp.
			const scale = ICON_SIDE / Math.max(meta.width, meta.height);
			density = Math.min(100_000, Math.max(1, 72 * scale));
		}
		const png = await sharp(bytes, {
			...(density ? { density } : {}),
			limitInputPixels: MAX_DRAWN_PIXELS,
			failOn: 'error'
		})
			.rotate()
			.resize(ICON_SIDE, ICON_SIDE, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
			.png({ compressionLevel: 9 })
			.toBuffer();
		return new Uint8Array(png);
	} catch {
		return { problem: 'not_an_image' };
	}
}

/** The icon's public address (served by the brand route, like logos). */
export const iconPath = (iconKey: string) => `/brand/${iconKey.replace('/brand/', '/')}`;

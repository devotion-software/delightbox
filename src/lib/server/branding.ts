import type { PhotographerData } from './data/index.ts';
import type { Brand } from './email/templates.ts';
import type { UploadedFonts } from '../design/fonts.ts';
import { fontPath } from './font-file.ts';
import { iconPath } from './icon.ts';
import { logoPath } from './logo.ts';

type Me = Awaited<ReturnType<PhotographerData['photographer']['get']>>;

/** A studio's logo for pages and emails, or null. */
export const logoView = (p: {
	logoKey: string | null;
	logoWidth: number | null;
	logoHeight: number | null;
}) =>
	p.logoKey && p.logoWidth && p.logoHeight
		? { url: logoPath(p.logoKey), width: p.logoWidth, height: p.logoHeight }
		: null;

/** The photographer's branding, for the branding page and the API. */
export const brandingView = (me: Me, origin: string) => ({
	businessName: me.businessName,
	slug: me.slug,
	brandColour: me.brandColour,
	logo: logoView(me),
	// The galleries' browser-tab icon (256px PNG), or null for the Delightbox icon.
	icon: me.iconKey ? iconPath(me.iconKey) : null,
	galleryBase: `${origin}/${me.slug}/`
});

/** A studio's branding for emails: logo addresses must be absolute. */
export const brandFor = (
	p: {
		businessName: string;
		brandColour: string | null;
		logoKey: string | null;
		logoWidth: number | null;
		logoHeight: number | null;
	},
	origin: string
): Brand => {
	const logo = logoView(p);
	return {
		name: p.businessName,
		colour: p.brandColour,
		logo: logo && { ...logo, url: origin + logo.url }
	};
};

type FontRow = {
	id: string;
	name: string;
	objectKey: string;
	format: 'woff2' | 'woff' | 'ttf' | 'otf';
	size: number;
	createdAt: Date;
};

/** An uploaded font for the editor and the API. `ref` is what a design stores. */
export const fontView = (f: FontRow) => ({
	id: f.id,
	ref: `upload:${f.id}`,
	name: f.name,
	format: f.format,
	size: f.size,
	url: fontPath(f.objectKey),
	createdAt: f.createdAt.toISOString()
});

/** Fonts as a design's renderer wants them: by reference. */
export const fontMap = (fonts: FontRow[]): UploadedFonts =>
	Object.fromEntries(
		fonts.map((f) => [
			`upload:${f.id}`,
			{ name: f.name, url: fontPath(f.objectKey), format: f.format }
		])
	);

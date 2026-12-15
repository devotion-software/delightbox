import type { PhotographerData } from './data/index.ts';
import type { Brand } from './email/templates.ts';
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

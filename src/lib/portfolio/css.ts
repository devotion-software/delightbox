// A portfolio's settings as CSS custom properties. As with gallery designs (design/css.ts),
// everything comes from the checked schema or our own font tables: no photographer text.
import { derivedColours } from '../design/colour.ts';
import { fontStack, type UploadedFonts } from '../design/fonts.ts';
import type { PortfolioSettings } from './schema.ts';

const RATIO = { landscape: '3 / 2', square: '1 / 1', portrait: '4 / 5' } as const;

export function portfolioVars(s: PortfolioSettings, uploads: UploadedFonts = {}) {
	const c = derivedColours(s.colors);
	return {
		'--p-bg': s.colors.background,
		'--p-fg': s.colors.text,
		'--p-accent': s.colors.accent,
		'--p-on-accent': c.onAccent,
		'--p-muted': c.muted,
		'--p-line': c.line,
		'--p-soft': c.soft,
		'--p-heading': fontStack(s.fonts.heading, uploads),
		'--p-body': fontStack(s.fonts.body, uploads),
		'--p-title': `${s.titleSize}px`,
		'--p-gap': `${s.gap}px`,
		'--p-radius': `${s.radius}px`,
		'--p-columns': String(s.columns),
		'--p-ratio': RATIO[s.coverShape],
		'--p-align': s.align
	};
}

/** Contact links we build ourselves from checked values (portfolio/schema.ts). */
export function contactLinks(c: PortfolioSettings['contact']) {
	const links: { kind: string; label: string; href: string; text: string }[] = [];
	if (c.email)
		links.push({ kind: 'email', label: 'Email', href: `mailto:${c.email}`, text: c.email });
	if (c.phone)
		links.push({
			kind: 'phone',
			label: 'Phone',
			href: `tel:${c.phone.replace(/[^0-9+]/g, '')}`,
			text: c.phone
		});
	if (c.website)
		links.push({
			kind: 'website',
			label: 'Website',
			href: c.website,
			text: c.website.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '')
		});
	if (c.instagram)
		links.push({
			kind: 'instagram',
			label: 'Instagram',
			href: `https://www.instagram.com/${c.instagram}/`,
			text: `@${c.instagram}`
		});
	if (c.facebook)
		links.push({
			kind: 'facebook',
			label: 'Facebook',
			href: `https://www.facebook.com/${c.facebook}`,
			text: 'Facebook'
		});
	return links;
}

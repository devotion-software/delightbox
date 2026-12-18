import { z } from 'zod';
import { fontRefSchema, type GalleryDesign } from '../design/schema.ts';
import { startingDesign, type StartingPoint } from '../design/starting-points.ts';

// A photographer's public portfolio (owner, 18 Dec 2026): a page of their chosen albums at
// /{studio}. Like gallery designs it is data, never code (CLAUDE.md rule 5): colours are hex,
// fonts come from the design library or the photographer's uploads, numbers have ranges, and
// text and links are rendered escaped. Contact links are built by us from checked values.

export const COVER_SHAPES = ['landscape', 'square', 'portrait'] as const;
export const INTRO_MAX = 1000;

const hexColour = z.string().regex(/^#[0-9a-f]{6}$/i, 'Use a 6-digit hex colour, e.g. #1a1a1a');
const int = (min: number, max: number) => z.number().int().min(min).max(max);
/** Empty, or a value that passes the check. */
const optional = (schema: z.ZodType<string>) => z.union([z.literal(''), schema]);

export const contactSchema = z.strictObject({
	email: optional(z.email('Enter an email address').max(254)),
	phone: optional(
		z
			.string()
			.trim()
			.max(30)
			.regex(/^\+?[0-9][0-9 ()-]{5,}$/, 'Enter a phone number')
	),
	// https only, so a link can never run script.
	website: optional(
		z.url({ protocol: /^https$/, error: 'Enter a web address starting https://' }).max(200)
	),
	// Handles only: we build the links ourselves.
	instagram: optional(
		z.string().regex(/^[A-Za-z0-9._]{1,30}$/, 'Enter your Instagram name, without the @')
	),
	facebook: optional(
		z.string().regex(/^[A-Za-z0-9.]{5,50}$/, 'Enter your Facebook page name, from its address')
	)
});

export type PortfolioContact = z.infer<typeof contactSchema>;

export const portfolioSettingsSchema = z.strictObject({
	version: z.literal(1),
	colors: z.strictObject({ background: hexColour, text: hexColour, accent: hexColour }),
	fonts: z.strictObject({ heading: fontRefSchema, body: fontRefSchema }),
	titleSize: int(20, 80),
	columns: int(1, 4),
	gap: int(0, 48),
	radius: int(0, 24),
	coverShape: z.enum(COVER_SHAPES),
	align: z.enum(['left', 'center', 'right']),
	intro: z.string().max(INTRO_MAX, `Keep the introduction under ${INTRO_MAX} characters`),
	contact: contactSchema,
	/** Categories with listed albums show as filter buttons. Off: categories stay private. */
	showCategories: z.boolean(),
	/** Off: the page is marked noindex. Galleries are always noindex. */
	indexable: z.boolean()
});

export type PortfolioSettings = z.infer<typeof portfolioSettingsSchema>;

/** The look of a portfolio, taken from a gallery design (a starting point or a preset). */
export type PortfolioLook = Pick<
	PortfolioSettings,
	'colors' | 'fonts' | 'titleSize' | 'columns' | 'gap' | 'radius' | 'align'
>;

export function lookFromDesign(design: GalleryDesign): PortfolioLook {
	return {
		colors: { ...design.colors },
		fonts: { ...design.fonts },
		titleSize: design.titleSize,
		columns: Math.min(design.columns, 4),
		gap: design.gap,
		radius: design.radius,
		align: design.align
	};
}

/** A new portfolio: the starting point's look, nothing filled in, both switches off. */
export function defaultPortfolio(point: StartingPoint = 'editorial'): PortfolioSettings {
	return {
		version: 1,
		...lookFromDesign(startingDesign(point)),
		coverShape: 'landscape',
		intro: '',
		contact: { email: '', phone: '', website: '', instagram: '', facebook: '' },
		showCategories: false,
		indexable: false
	};
}

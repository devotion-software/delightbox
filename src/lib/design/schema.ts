import { z } from 'zod';

// Gallery design is data, never code (CLAUDE.md rule 5). Every value that reaches CSS is
// constrained here: colours are hex only, font names come from a fixed pattern, numbers
// have ranges. Text (welcome message) is always rendered escaped, never as HTML.

export const LIBRARY_FONTS = [
	'Cormorant Garamond',
	'Playfair Display',
	'DM Serif Display',
	'Space Grotesk',
	'Manrope',
	'Inter'
] as const;

export const BLOCK_TYPES = ['cover', 'title', 'welcome', 'menu', 'buttons', 'photos'] as const;
export type BlockType = (typeof BLOCK_TYPES)[number];

const hexColour = z.string().regex(/^#[0-9a-f]{6}$/i, 'Use a 6-digit hex colour, e.g. #1a1a1a');

/** A library font name, or `upload:{id}` for a photographer's uploaded font. */
export const fontRefSchema = z.union([
	z.enum(LIBRARY_FONTS),
	z.string().regex(/^upload:[0-9a-z]{25}$/, 'Unknown font')
]);

const int = (min: number, max: number) => z.number().int().min(min).max(max);

export const galleryDesignSchema = z
	.strictObject({
		version: z.literal(1),
		colors: z.strictObject({ background: hexColour, text: hexColour, accent: hexColour }),
		fonts: z.strictObject({ heading: fontRefSchema, body: fontRefSchema }),
		titleSize: int(20, 80),
		columns: int(1, 5),
		gap: int(0, 32),
		radius: int(0, 24),
		photoHeight: int(100, 320),
		coverHeight: int(160, 480),
		align: z.enum(['left', 'center', 'right']),
		menu: z.enum(['top', 'side']),
		grid: z.enum(['even', 'masonry']),
		masonryDirection: z.enum(['columns', 'rows']),
		titlePosition: z.enum(['below-cover', 'on-cover']),
		blocks: z.array(z.strictObject({ type: z.enum(BLOCK_TYPES), visible: z.boolean() })),
		welcomeMessage: z.string().max(1000),
		// Added by the owner (docs/DECISIONS.md).
		showDate: z.boolean(),
		showFilenames: z.boolean(),
		showCounts: z.boolean()
	})
	.refine(
		(d) =>
			d.blocks.length === BLOCK_TYPES.length &&
			BLOCK_TYPES.every((t) => d.blocks.some((b) => b.type === t)),
		{ message: 'Each page block must appear exactly once', path: ['blocks'] }
	);

export type GalleryDesign = z.infer<typeof galleryDesignSchema>;

/** Parse untrusted input (form posts, API calls, stored rows). Throws on anything invalid. */
export function parseDesign(input: unknown): GalleryDesign {
	return galleryDesignSchema.parse(input);
}

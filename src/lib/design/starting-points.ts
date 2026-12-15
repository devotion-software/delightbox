import { BLOCK_TYPES, parseDesign, type BlockType, type GalleryDesign } from './schema.ts';

// Values from design/README.md and the editor mockup, with the owner's changes in
// docs/DECISIONS.md (Editorial has its cover on). These are starting points: once picked,
// every setting can change.

export const STARTING_POINTS = ['editorial', 'studio', 'cinematic'] as const;
export type StartingPoint = (typeof STARTING_POINTS)[number];

const blocks = (hidden: BlockType[] = [], order: readonly BlockType[] = BLOCK_TYPES) =>
	order.map((type) => ({ type, visible: !hidden.includes(type) }));

const shared = {
	version: 1,
	photoHeight: 180,
	coverHeight: 280,
	masonryDirection: 'columns',
	welcomeMessage: '',
	showDate: true
} as const;

const designs: Record<StartingPoint, GalleryDesign> = {
	editorial: {
		...shared,
		colors: { background: '#ffffff', text: '#161616', accent: '#161616' },
		fonts: { heading: 'Cormorant Garamond', body: 'Inter' },
		titleSize: 52,
		columns: 3,
		gap: 16,
		radius: 0,
		align: 'center',
		menu: 'top',
		grid: 'masonry',
		masonryDirection: 'columns',
		titlePosition: 'below-cover',
		coverHeight: 480,
		// As in the mockup: title and buttons, then the cover, then the menu and photos.
		blocks: blocks([], ['title', 'welcome', 'buttons', 'cover', 'menu', 'photos']),
		showFilenames: false,
		showCounts: false
	},
	studio: {
		...shared,
		colors: { background: '#ffffff', text: '#161616', accent: '#161616' },
		fonts: { heading: 'Space Grotesk', body: 'Inter' },
		titleSize: 30,
		columns: 3,
		gap: 8,
		radius: 8,
		align: 'left',
		menu: 'side',
		grid: 'even',
		titlePosition: 'below-cover',
		blocks: blocks(['cover']),
		showFilenames: true,
		showCounts: true
	},
	cinematic: {
		...shared,
		colors: { background: '#121212', text: '#f2f2f0', accent: '#f2f2f0' },
		fonts: { heading: 'Manrope', body: 'Manrope' },
		titleSize: 48,
		columns: 4,
		gap: 4,
		radius: 0,
		align: 'left',
		menu: 'top',
		grid: 'masonry',
		masonryDirection: 'rows',
		titlePosition: 'on-cover',
		coverHeight: 480,
		photoHeight: 300,
		blocks: blocks(),
		showFilenames: false,
		showCounts: false
	}
};

/** A fresh, validated copy, safe to edit. */
export function startingDesign(point: StartingPoint): GalleryDesign {
	return parseDesign(structuredClone(designs[point]));
}

export const DEFAULT_STARTING_POINT: StartingPoint = 'editorial';

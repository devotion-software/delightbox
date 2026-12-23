// Drawn stand-ins for a wedding by the sea, for the home page's sample album. No photo of a
// real person is used to sell the product.
export const SCENES = {
	shore: { width: 1600, height: 900, alt: 'A couple on a beach at sunset' },
	lighthouse: { width: 800, height: 1100, alt: 'A lighthouse on a headland' },
	boats: { width: 1200, height: 800, alt: 'Three sailing boats in the bay' },
	flowers: { width: 800, height: 1000, alt: 'A bouquet in a jug' },
	marquee: { width: 1200, height: 800, alt: 'A lit marquee at night' },
	rings: { width: 1000, height: 800, alt: 'Two rings on a shell' },
	cliffs: { width: 800, height: 1100, alt: 'Gulls above the cliffs' }
} as const;
export type SceneName = keyof typeof SCENES;

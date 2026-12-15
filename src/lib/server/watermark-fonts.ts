import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { LIBRARY_FONTS } from '../design/schema.ts';

// Font files for text watermarks (step 19): the same files the gallery serves, read from the
// installed @fontsource packages (runtime dependencies). Each font comes as a Latin file and
// a Latin Extended one; characters are looked up in that order.

type LibraryFont = (typeof LIBRARY_FONTS)[number];

const FILES: Record<LibraryFont, string> = {
	'Cormorant Garamond': '@fontsource-variable/cormorant-garamond/files/cormorant-garamond',
	'Playfair Display': '@fontsource-variable/playfair-display/files/playfair-display',
	'DM Serif Display': '@fontsource/dm-serif-display/files/dm-serif-display',
	'Space Grotesk': '@fontsource-variable/space-grotesk/files/space-grotesk',
	Manrope: '@fontsource-variable/manrope/files/manrope',
	Inter: '@fontsource-variable/inter/files/inter'
};
/** DM Serif Display has one weight; the others are variable fonts. */
const SUFFIX = (font: LibraryFont) => (font === 'DM Serif Display' ? '400-normal' : 'wght-normal');

const require = createRequire(import.meta.url);
const cache = new Map<string, Promise<Uint8Array[]>>();

/** Paths of a library font's files, Latin first. */
export function libraryFontPaths(font: LibraryFont) {
	return ['latin', 'latin-ext'].map((subset) =>
		require.resolve(`${FILES[font]}-${subset}-${SUFFIX(font)}.woff2`)
	);
}

export const isLibraryFont = (font: string): font is LibraryFont =>
	(LIBRARY_FONTS as readonly string[]).includes(font);

/** A library font's files (cached: there are six, each under 100 KB). */
export function libraryFontFiles(font: LibraryFont) {
	let files = cache.get(font);
	if (!files) {
		files = Promise.all(libraryFontPaths(font).map(async (p) => new Uint8Array(await readFile(p))));
		cache.set(font, files);
	}
	return files;
}

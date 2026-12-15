// The library fonts, self-hosted from Fontsource (OFL), Latin and Latin Extended only. A page
// declares just the fonts its design uses, and browsers fetch only the character ranges a page
// needs. Font names come from this table, never from stored text. Regenerate the table from the
// packages' index.css if they change (file names and unicode-range).
import type { GalleryDesign } from './schema.ts';
import f0a from '@fontsource-variable/cormorant-garamond/files/cormorant-garamond-latin-wght-normal.woff2?url';
import f0b from '@fontsource-variable/cormorant-garamond/files/cormorant-garamond-latin-ext-wght-normal.woff2?url';
import f1a from '@fontsource-variable/playfair-display/files/playfair-display-latin-wght-normal.woff2?url';
import f1b from '@fontsource-variable/playfair-display/files/playfair-display-latin-ext-wght-normal.woff2?url';
import f2a from '@fontsource/dm-serif-display/files/dm-serif-display-latin-400-normal.woff2?url';
import f2b from '@fontsource/dm-serif-display/files/dm-serif-display-latin-ext-400-normal.woff2?url';
import f3a from '@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2?url';
import f3b from '@fontsource-variable/space-grotesk/files/space-grotesk-latin-ext-wght-normal.woff2?url';
import f4a from '@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2?url';
import f4b from '@fontsource-variable/manrope/files/manrope-latin-ext-wght-normal.woff2?url';
import f5a from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url';
import f5b from '@fontsource-variable/inter/files/inter-latin-ext-wght-normal.woff2?url';

type Face = { url: string; weight: string; range: string };
const LIBRARY: Record<string, { kind: 'serif' | 'sans'; faces: Face[] }> = {
	'Cormorant Garamond': {
		kind: 'serif',
		faces: [
			{
				url: f0a,
				weight: '300 700',
				range:
					'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'
			},
			{
				url: f0b,
				weight: '300 700',
				range:
					'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF'
			}
		]
	},
	'Playfair Display': {
		kind: 'serif',
		faces: [
			{
				url: f1a,
				weight: '400 900',
				range:
					'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'
			},
			{
				url: f1b,
				weight: '400 900',
				range:
					'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF'
			}
		]
	},
	'DM Serif Display': {
		kind: 'serif',
		faces: [
			{
				url: f2a,
				weight: '400',
				range:
					'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'
			},
			{
				url: f2b,
				weight: '400',
				range:
					'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF'
			}
		]
	},
	'Space Grotesk': {
		kind: 'sans',
		faces: [
			{
				url: f3a,
				weight: '300 700',
				range:
					'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'
			},
			{
				url: f3b,
				weight: '300 700',
				range:
					'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF'
			}
		]
	},
	Manrope: {
		kind: 'sans',
		faces: [
			{
				url: f4a,
				weight: '200 800',
				range:
					'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'
			},
			{
				url: f4b,
				weight: '200 800',
				range:
					'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF'
			}
		]
	},
	Inter: {
		kind: 'sans',
		faces: [
			{
				url: f5a,
				weight: '100 900',
				range:
					'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'
			},
			{
				url: f5b,
				weight: '100 900',
				range:
					'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C4,U+2113,U+2C60-2C7F,U+A720-A7FF'
			}
		]
	}
};

const FALLBACK = {
	serif: 'Georgia, "Times New Roman", serif',
	sans: 'system-ui, -apple-system, "Segoe UI", sans-serif'
};

/** The CSS font-family for a design font. Uploaded fonts arrive later; until then, a fallback. */
export function fontStack(font: string): string {
	const entry = LIBRARY[font];
	if (!entry) return FALLBACK.sans;
	return `"${font} DB", ${FALLBACK[entry.kind]}`;
}

/** @font-face rules for the fonts a design uses (each library font once). */
export function fontFaces(design: { fonts: { heading: string; body: string } }): string {
	const names = [...new Set([design.fonts.heading, design.fonts.body])];
	return names
		.flatMap((name) =>
			(LIBRARY[name]?.faces ?? []).map(
				(f) =>
					`@font-face{font-family:"${name} DB";font-style:normal;font-display:swap;font-weight:${f.weight};src:url(${f.url}) format("woff2");unicode-range:${f.range}}`
			)
		)
		.join('\n');
}

/** The Latin file of each font in use, worth preloading. */
export function fontPreloads(design: Pick<GalleryDesign, 'fonts'>): string[] {
	return [...new Set([design.fonts.heading, design.fonts.body])].flatMap((n) =>
		LIBRARY[n] ? [LIBRARY[n].faces[0].url] : []
	);
}

/** @font-face rules for every library font (the editor shows each choice in its own font). */
export function allFontFaces(): string {
	return Object.keys(LIBRARY)
		.map((name) => fontFaces({ fonts: { heading: name, body: name } }))
		.join('\n');
}

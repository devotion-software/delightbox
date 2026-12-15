// Checks an uploaded font (step 15). The format comes from the file's own bytes. Browsers
// sanitise fonts before using them, so this only refuses files that are not fonts at all.

/** Under adapter-node's default 512 KB body limit, like logos. */
export const FONT_MAX_BYTES = 500 * 1024;
const FONT_MIN_BYTES = 256;

export type FontFormat = 'woff2' | 'woff' | 'ttf' | 'otf';
export type FontProblem = 'too_large' | 'not_a_font';

export const FONT_TYPES: Record<FontFormat, string> = {
	woff2: 'font/woff2',
	woff: 'font/woff',
	ttf: 'font/ttf',
	otf: 'font/otf'
};

const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));
const u16 = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u32 = (b: Uint8Array, i: number) =>
	((b[i] << 24) >>> 0) + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);

const SFNT = ['\x00\x01\x00\x00', 'true', 'OTTO'];

export function checkFont(bytes: Uint8Array): { format: FontFormat } | { problem: FontProblem } {
	if (bytes.length > FONT_MAX_BYTES) return { problem: 'too_large' };
	if (bytes.length < FONT_MIN_BYTES) return { problem: 'not_a_font' };
	const tag = ascii(bytes, 0, 4);
	// WOFF and WOFF2 record the whole file's length and the font inside.
	if (tag === 'wOF2' || tag === 'wOFF') {
		if (u32(bytes, 8) !== bytes.length || !SFNT.includes(ascii(bytes, 4, 4)))
			return { problem: 'not_a_font' };
		const tables = u16(bytes, 12);
		if (tables < 1 || tables > 100) return { problem: 'not_a_font' };
		return { format: tag === 'wOF2' ? 'woff2' : 'woff' };
	}
	if (SFNT.includes(tag)) {
		const tables = u16(bytes, 4);
		if (tables < 1 || tables > 100 || 12 + tables * 16 > bytes.length)
			return { problem: 'not_a_font' };
		return { format: tag === 'OTTO' ? 'otf' : 'ttf' };
	}
	return { problem: 'not_a_font' };
}

export const FONT_MESSAGES: Record<FontProblem, string> = {
	too_large: 'The font must be 500 KB or smaller. A WOFF2 file is usually the smallest.',
	not_a_font: 'Use a WOFF2, WOFF, TTF or OTF font file.'
};

/** A font's public address (cached for good: its name is random and never reused). */
export const fontPath = (key: string) => `/brand/${key.replace('/brand/', '/')}`;

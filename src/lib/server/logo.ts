// Checks a logo before it is stored (step 14). Only PNG, JPEG and WebP are stored: SVG can carry
// scripts (CLAUDE.md rule 5), so an SVG upload is drawn into a PNG first (logo-svg.ts) and the
// SVG itself is never kept. The type and size come from the file's own bytes, not from what the
// browser claims.

/** Under adapter-node's default 512 KB body limit. The web app resizes logos before sending. */
export const LOGO_MAX_BYTES = 500 * 1024;
export const LOGO_MAX_SIDE = 4000;
export const LOGO_MIN_SIDE = 16;

export type LogoFile = {
	type: 'image/png' | 'image/jpeg' | 'image/webp';
	ext: 'png' | 'jpg' | 'webp';
	width: number;
	height: number;
};

const u16be = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
const u16le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u24le = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const u32be = (b: Uint8Array, i: number) =>
	((b[i] << 24) >>> 0) + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);
const ascii = (b: Uint8Array, i: number, n: number) => String.fromCharCode(...b.subarray(i, i + n));

function png(b: Uint8Array): [number, number] | null {
	const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
	if (b.length < 24 || sig.some((v, i) => b[i] !== v) || ascii(b, 12, 4) !== 'IHDR') return null;
	return [u32be(b, 16), u32be(b, 20)];
}

function jpeg(b: Uint8Array): [number, number] | null {
	if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
	let i = 2;
	while (i + 9 < b.length) {
		if (b[i] !== 0xff) return null;
		const marker = b[i + 1];
		if (marker === 0xff) {
			i++;
			continue;
		}
		const length = u16be(b, i + 2);
		// Start-of-frame markers (not DHT C4, JPG C8 or DAC CC) carry the size.
		if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
			return [u16be(b, i + 7), u16be(b, i + 5)];
		i += 2 + length;
	}
	return null;
}

function webp(b: Uint8Array): [number, number] | null {
	if (b.length < 30 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WEBP') return null;
	const chunk = ascii(b, 12, 4);
	if (chunk === 'VP8X') return [u24le(b, 24) + 1, u24le(b, 27) + 1];
	if (chunk === 'VP8L') {
		if (b[20] !== 0x2f) return null;
		const bits = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24);
		return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
	}
	if (chunk === 'VP8 ') {
		if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
		return [u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff];
	}
	return null;
}

export type LogoProblem = 'too_large' | 'not_an_image' | 'wrong_dimensions' | 'svg_links';

/** What the file really is, or why it is refused. */
export function checkLogo(bytes: Uint8Array): LogoFile | { problem: LogoProblem } {
	if (bytes.length > LOGO_MAX_BYTES) return { problem: 'too_large' };
	const found: [LogoFile['type'], LogoFile['ext'], [number, number] | null][] = [
		['image/png', 'png', png(bytes)],
		['image/jpeg', 'jpg', jpeg(bytes)],
		['image/webp', 'webp', webp(bytes)]
	];
	const match = found.find(([, , size]) => size !== null);
	if (!match) return { problem: 'not_an_image' };
	const [type, ext, [width, height]] = match as [
		LogoFile['type'],
		LogoFile['ext'],
		[number, number]
	];
	const ok = (n: number) => n >= LOGO_MIN_SIDE && n <= LOGO_MAX_SIDE;
	if (!ok(width) || !ok(height)) return { problem: 'wrong_dimensions' };
	return { type, ext, width, height };
}

export const LOGO_MESSAGES: Record<LogoProblem, string> = {
	too_large: 'The logo must be 500 KB or smaller.',
	not_an_image: 'Use an SVG, PNG, JPEG or WebP image.',
	wrong_dimensions: `The logo must be between ${LOGO_MIN_SIDE} and ${LOGO_MAX_SIDE} pixels on each side.`,
	svg_links:
		'This SVG links to other files or uses features we cannot accept. Export it with everything embedded, or as a PNG.'
};

/** The logo's public address. Its name changes with every new logo, so it is cached for good. */
export const logoPath = (logoKey: string) => `/brand/${logoKey.replace('/brand/', '/')}`;

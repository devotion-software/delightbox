// Colour arithmetic for gallery designs: WCAG contrast, mixing, and the colours a page derives
// from the three a photographer picks. Inputs are 6-digit hex, already checked by the schema.

type Rgb = [number, number, number];

const rgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const hex = (c: Rgb) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

/** Relative luminance (WCAG 2.x). */
export function luminance(colour: string): number {
	const [r, g, b] = rgb(colour).map((v) => {
		const s = v / 255;
		return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Contrast ratio between two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
	return (hi + 0.05) / (lo + 0.05);
}

/** `a` mixed into `b`: amount 0 is all b, 1 is all a. */
export function mix(a: string, b: string, amount: number): string {
	const [x, y] = [rgb(a), rgb(b)];
	return hex([0, 1, 2].map((i) => x[i] * amount + y[i] * (1 - amount)) as Rgb);
}

/** White or near-black, whichever reads better on the colour (button text on the accent). */
export function textOn(colour: string): '#ffffff' | '#161616' {
	return contrast('#ffffff', colour) >= contrast('#161616', colour) ? '#ffffff' : '#161616';
}

/** Below these, the editor warns (docs/SPEC.md): text 4.5:1, accent 3:1. */
export function contrastWarnings(colors: { background: string; text: string; accent: string }) {
	const warnings: ('text' | 'accent')[] = [];
	if (contrast(colors.text, colors.background) < 4.5) warnings.push('text');
	if (contrast(colors.accent, colors.background) < 3) warnings.push('accent');
	return warnings;
}

/**
 * Colours the page derives: muted text (as faint as possible while still 4.5:1 where the main
 * text allows it), lines and soft fills.
 */
export function derivedColours(colors: { background: string; text: string; accent: string }) {
	const { background: bg, text } = colors;
	let muted = text;
	for (let amount = 0.55; amount <= 1.0001; amount += 0.05) {
		muted = mix(text, bg, amount);
		if (contrast(muted, bg) >= 4.5) break;
	}
	return {
		muted,
		line: mix(text, bg, 0.16),
		soft: mix(text, bg, 0.07),
		onAccent: textOn(colors.accent)
	};
}

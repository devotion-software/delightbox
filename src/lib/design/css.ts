// A design as CSS custom properties. Everything here comes from the checked schema (hex
// colours, bounded whole numbers, fixed choices) or from tables in our code (fonts), so no
// photographer text ever reaches CSS (CLAUDE.md rule 5).
import { derivedColours } from './colour.ts';
import { fontStack, type UploadedFonts } from './fonts.ts';
import type { GalleryDesign } from './schema.ts';

export function designVars(d: GalleryDesign, uploads: UploadedFonts = {}): Record<string, string> {
	const c = derivedColours(d.colors);
	return {
		'--g-bg': d.colors.background,
		'--g-fg': d.colors.text,
		'--g-accent': d.colors.accent,
		'--g-on-accent': c.onAccent,
		'--g-muted': c.muted,
		'--g-line': c.line,
		'--g-soft': c.soft,
		'--g-heading': fontStack(d.fonts.heading, uploads),
		'--g-body': fontStack(d.fonts.body, uploads),
		'--g-title': `${d.titleSize}px`,
		'--g-gap': `${d.gap}px`,
		'--g-radius': `${d.radius}px`,
		'--g-cover': `${d.coverHeight}px`,
		'--g-columns': String(d.columns),
		'--g-align': d.align
	};
}

export const styleAttr = (vars: Record<string, string>) =>
	Object.entries(vars)
		.map(([k, v]) => `${k}:${v}`)
		.join(';');

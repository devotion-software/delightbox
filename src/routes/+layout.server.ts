import { THEME_COOKIE, parseTheme } from '#lib/theme.ts';
import type { LayoutServerLoad } from './$types';

// Read on the server so the first paint already has the right theme (no flash).
export const load: LayoutServerLoad = ({ cookies }) => ({
	theme: parseTheme(cookies.get(THEME_COOKIE))
});

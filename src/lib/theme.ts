/** Admin screens' colour theme. No cookie = follow the system setting. */
export type Theme = 'light' | 'dark' | 'system';
export const THEME_COOKIE = 'admin_theme';
export const parseTheme = (value: string | undefined): Theme =>
	value === 'light' || value === 'dark' ? value : 'system';

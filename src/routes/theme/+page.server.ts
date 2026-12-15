import { redirect } from '@sveltejs/kit';
import { text } from '#lib/server/form.ts';
import { safeNext } from '#lib/safe-next.ts';
import { THEME_COOKIE, parseTheme } from '#lib/theme.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = () => redirect(303, '/dashboard');

export const actions: Actions = {
	default: async ({ cookies, request }) => {
		const form = await request.formData();
		const theme = parseTheme(text(form, 'theme'));
		if (theme === 'system') cookies.delete(THEME_COOKIE, { path: '/' });
		else
			cookies.set(THEME_COOKIE, theme, {
				path: '/',
				maxAge: 365 * 86_400,
				sameSite: 'lax',
				httpOnly: false
			});
		redirect(303, safeNext(text(form, 'back')));
	}
};

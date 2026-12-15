import { redirect } from '@sveltejs/kit';
import { safeNext } from '#lib/safe-next.ts';
import type { Actions, PageServerLoad } from './$types';

// Offered once after signing in with a code. "Not now" is remembered per browser, because a
// passkey belongs to a device: a new laptop is asked again.
const COOKIE = 'passkey_offer';

export const load: PageServerLoad = ({ cookies, url }) => {
	const next = safeNext(url.searchParams.get('next'));
	if (cookies.get(COOKIE) === 'no') redirect(303, next);
	return { next };
};

export const actions: Actions = {
	notNow: ({ cookies, url }) => {
		cookies.set(COOKIE, 'no', { path: '/', maxAge: 365 * 86_400, sameSite: 'lax' });
		redirect(303, safeNext(url.searchParams.get('next')));
	}
};

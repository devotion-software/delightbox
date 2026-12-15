import { redirect } from '@sveltejs/kit';
import { auth } from '#lib/server/auth/index.ts';
import type { Actions } from './$types';

export const actions: Actions = {
	default: async ({ request }) => {
		// Ends the session in the database; the cookie is cleared via sveltekitCookies.
		await auth.api.signOut({ headers: request.headers });
		redirect(303, '/signin');
	}
};

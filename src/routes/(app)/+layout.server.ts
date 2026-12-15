import { APP_NAME } from '$app/env/private';
import { forPhotographer } from '#lib/server/data/index.ts';
import type { LayoutServerLoad } from './$types';

// hooks.server.ts has already sent anyone without an account to /signin.
export const load: LayoutServerLoad = async ({ locals }) => {
	const me = await forPhotographer(locals.photographerId!).photographer.get();
	return { appName: APP_NAME, businessName: me.businessName, email: locals.user!.email };
};

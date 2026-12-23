import { APP_NAME } from '$app/env/private';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => ({
	appName: APP_NAME,
	signedIn: Boolean(locals.photographerId)
});

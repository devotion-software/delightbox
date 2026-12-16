import { redirect } from '@sveltejs/kit';
import { safeNext } from '#lib/safe-next.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, url }) => {
	const next = safeNext(url.searchParams.get('next'));
	if (locals.photographerId) redirect(303, next);
	// Back here after deleting an account (step 25).
	return { next, deleted: url.searchParams.has('deleted') };
};

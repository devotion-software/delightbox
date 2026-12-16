import { forPhotographer } from '#lib/server/data/index.ts';
import { billingView } from '#lib/server/billing.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => ({
	billing: await billingView(forPhotographer(locals.photographerId!))
});

import { forPhotographer } from '#lib/server/data/index.ts';
import type { PageServerLoad } from './$types';

// Account → Price list (step 31): print products, sizes, prices and postage. The page saves
// through PUT /api/v1/me/price-list, the same as native apps would.

export const load: PageServerLoad = async ({ locals }) => ({
	priceList: await forPhotographer(locals.photographerId!).priceList.get()
});

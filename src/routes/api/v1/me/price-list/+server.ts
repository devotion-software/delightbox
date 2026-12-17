import { api, jsonBody, ok } from '#lib/server/api.ts';
import { forPhotographer } from '#lib/server/data/index.ts';
import { priceListInput } from '#lib/price-list.ts';
import type { RequestHandler } from './$types';

/** The print price list (step 31): products, their sizes and prices, and postage. */
export const GET: RequestHandler = api(async ({ locals }) =>
	ok({ priceList: await forPhotographer(locals.photographerId!).priceList.get() })
);

/**
 * Saves the whole list in the order given. Items with an ID are changed, items without one are
 * added, and anything left out is deleted. Orders keep their own copy of what was bought.
 */
export const PUT: RequestHandler = api(async ({ locals, request }) => {
	const input = await jsonBody(request, priceListInput);
	return ok({ priceList: await forPhotographer(locals.photographerId!).priceList.replace(input) });
});

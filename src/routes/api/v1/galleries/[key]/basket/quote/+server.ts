import { api, jsonBody } from '#lib/server/api.ts';
import { apiError } from '#lib/server/auth/access.ts';
import { withGallery } from '#lib/server/gallery-api.ts';
import { priceBasket } from '#lib/prices.ts';
import { saleOf } from '#lib/server/selling.ts';
import { clientPhotoIds } from '#lib/server/served-photos.ts';
import { sellerGateway } from '#lib/server/stripe.ts';
import { z } from 'zod';
import type { RequestHandler } from './$types';

/**
 * Prices a client's basket (step 27) with the album's current prices: photos no longer in the
 * album are left out and listed. The basket itself lives in the client's browser; checkout
 * (step 28) prices it again here. 409 not_for_sale when the album's downloads are not paid.
 */
export const POST: RequestHandler = api(async (event) => {
	const basket = await jsonBody(
		event.request,
		z.strictObject({
			photoIds: z
				.array(z.string().regex(/^[0-9a-z]{25}$/))
				.max(10_000)
				.default([]),
			wholeAlbum: z.boolean().default(false)
		})
	);
	return withGallery(event, async (gallery) => {
		const sale = saleOf(gallery, sellerGateway !== null);
		if (!sale) return apiError(409, 'not_for_sale');
		const quote = priceBasket(sale, await clientPhotoIds(gallery), basket);
		return { ...quote, open: sale.open };
	});
});

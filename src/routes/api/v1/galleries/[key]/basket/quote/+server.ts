import { api, jsonBody } from '#lib/server/api.ts';
import { apiError } from '#lib/server/auth/access.ts';
import { withGallery } from '#lib/server/gallery-api.ts';
import { priceBasket } from '#lib/prices.ts';
import { pricePrints, printLinesInput } from '#lib/price-list.ts';
import { saleOf } from '#lib/server/selling.ts';
import { clientPhotoShapes, clientPrintSale } from '#lib/server/served-photos.ts';
import { sellerGateway } from '#lib/server/stripe.ts';
import { z } from 'zod';
import type { RequestHandler } from './$types';

/**
 * Prices a client's basket with the album's current prices and price list: paid downloads
 * (step 27) and prints with postage (step 32). Photos no longer in the album are left out and
 * listed, and so are print lines whose photo or size has gone or whose crop does not fit. The
 * basket itself lives in the client's browser; checkout prices it again. 409 not_for_sale
 * when the album sells neither downloads nor prints.
 */
export const POST: RequestHandler = api(async (event) => {
	const basket = await jsonBody(
		event.request,
		z.strictObject({
			photoIds: z
				.array(z.string().regex(/^[0-9a-z]{25}$/))
				.max(10_000)
				.default([]),
			wholeAlbum: z.boolean().default(false),
			prints: printLinesInput.default([])
		})
	);
	return withGallery(event, async (gallery) => {
		const sale = saleOf(gallery, sellerGateway !== null);
		const prints = await clientPrintSale(gallery);
		if (!sale && !prints) return apiError(409, 'not_for_sale');
		const photos = await clientPhotoShapes(gallery);
		// Downloads that are not paid price nothing: any asked for come back as missing.
		const downloads = priceBasket(
			sale ?? { photoPricePence: null, albumPricePence: null },
			// Only files that can be downloaded (18 Dec 2026); others come back as missing.
			photos.filter((p) => p.downloadable).map((p) => p.id),
			basket
		);
		const printQuote = prints
			? pricePrints(
					prints,
					photos.filter((p) => p.printable),
					basket.prints
				)
			: basket.prints.length
				? {
						lines: [],
						postagePence: 0,
						totalPence: 0,
						dropped: basket.prints.map((l) => ({ id: l.id, reason: 'size' as const }))
					}
				: null;
		return {
			...downloads,
			open: (sale ?? prints)!.open,
			prints: printQuote,
			grandTotalPence: downloads.totalPence + (printQuote?.totalPence ?? 0)
		};
	});
});

import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import { portfolioView } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

/** Exactly these albums on the portfolio, in this order. */
export const PUT: RequestHandler = api(async (event) => {
	const { albumIds } = await jsonBody(event.request, inputs.portfolioAlbums);
	const data = dataFor(event);
	const portfolio = await data.portfolio.setAlbums(albumIds);
	const me = await data.photographer.get();
	return ok({ portfolio: portfolioView(portfolio, me.slug) });
});

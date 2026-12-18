import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import { portfolioView } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

// Public portfolio (owner, 18 Dec 2026): on or off, its settings, and the listed albums.

export const GET: RequestHandler = api(async (event) => {
	const data = dataFor(event);
	const [portfolio, me] = await Promise.all([data.portfolio.get(), data.photographer.get()]);
	return ok({ portfolio: portfolioView(portfolio, me.slug) });
});

export const PATCH: RequestHandler = api(async (event) => {
	const input = await jsonBody(event.request, inputs.portfolio);
	const data = dataFor(event);
	const portfolio = await data.portfolio.update(
		input as Parameters<typeof data.portfolio.update>[0]
	);
	const me = await data.photographer.get();
	return ok({ portfolio: portfolioView(portfolio, me.slug) });
});

import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

/** Whether this album is on the portfolio. */
export const GET: RequestHandler = api(async (event) =>
	ok({ listed: await dataFor(event).portfolio.isListed(event.params.id) })
);

/** On: added at the end. Off: taken off. Invite-only albums are refused (409 not_listable). */
export const PUT: RequestHandler = api(async (event) => {
	const { listed } = await jsonBody(event.request, inputs.portfolioListed);
	const data = dataFor(event);
	await data.portfolio.setListed(event.params.id, listed);
	return ok({ listed: await data.portfolio.isListed(event.params.id) });
});

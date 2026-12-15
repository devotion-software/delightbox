import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import { brandingView } from '#lib/server/branding.ts';
import type { RequestHandler } from './$types';

/** Business name, studio address, brand colour and logo. */
export const GET: RequestHandler = api(async (event) =>
	ok({ branding: brandingView(await dataFor(event).photographer.get(), event.url.origin) })
);

/**
 * Change the business name, studio address or brand colour (null removes it). Old gallery
 * links keep working after an address change: they redirect to the new one.
 */
export const PATCH: RequestHandler = api(async (event) => {
	const input = await jsonBody(event.request, inputs.branding);
	const data = dataFor(event);
	await data.photographer.update(input);
	return ok({ branding: brandingView(await data.photographer.get(), event.url.origin) });
});

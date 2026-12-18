import { api, dataFor, inputs, jsonBody, noContent } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = api(async (event) => {
	const { name } = await jsonBody(event.request, inputs.categoryName);
	await dataFor(event).categories.rename(event.params.id, name);
	return noContent();
});

/** Its albums are kept; they just leave the category. */
export const DELETE: RequestHandler = api(async (event) => {
	await dataFor(event).categories.delete(event.params.id);
	return noContent();
});

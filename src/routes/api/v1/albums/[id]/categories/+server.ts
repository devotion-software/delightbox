import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = api(async (event) =>
	ok({ categoryIds: await dataFor(event).categories.forAlbum(event.params.id) })
);

/** The album's categories: exactly these. An empty list takes it out of all of them. */
export const PUT: RequestHandler = api(async (event) => {
	const { categoryIds } = await jsonBody(event.request, inputs.albumCategories);
	const data = dataFor(event);
	await data.categories.setForAlbum(event.params.id, categoryIds);
	return ok({ categoryIds: await data.categories.forAlbum(event.params.id) });
});

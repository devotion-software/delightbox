import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import { categoryView } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

/** Your album categories, A to Z, with how many albums are in each. */
export const GET: RequestHandler = api(async (event) => {
	const categories = await dataFor(event).categories.list();
	return ok({ categories: categories.map(categoryView) });
});

export const POST: RequestHandler = api(async (event) => {
	const { name } = await jsonBody(event.request, inputs.categoryName);
	const category = await dataFor(event).categories.create(name);
	return ok({ category: categoryView(category) }, 201);
});

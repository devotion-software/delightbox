import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import { albumView } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = api(async (event) => {
	const data = dataFor(event);
	const [albums, categories] = await Promise.all([data.albums.list(), data.categories.byAlbum()]);
	return ok({
		albums: albums.map((a) => ({ ...albumView(a), categoryIds: categories.get(a.id) ?? [] }))
	});
});

export const POST: RequestHandler = api(async (event) => {
	const input = await jsonBody(event.request, inputs.createAlbum);
	const created = await dataFor(event).albums.create(input);
	return ok({ album: albumView(created) }, 201);
});

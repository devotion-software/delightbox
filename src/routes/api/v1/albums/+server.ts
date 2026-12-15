import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import { albumView } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = api(async (event) => {
	const albums = await dataFor(event).albums.list();
	return ok({ albums: albums.map(albumView) });
});

export const POST: RequestHandler = api(async (event) => {
	const input = await jsonBody(event.request, inputs.createAlbum);
	const created = await dataFor(event).albums.create(input);
	return ok({ album: albumView(created) }, 201);
});

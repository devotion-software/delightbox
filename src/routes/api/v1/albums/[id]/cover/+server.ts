import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import { albumView } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

/** Makes a photo in this album the cover. */
export const PUT: RequestHandler = api(async (event) => {
	const { photoId } = await jsonBody(event.request, inputs.cover);
	const data = dataFor(event);
	await data.albums.setCover(event.params.id, { photoId });
	return ok({ album: albumView(await data.albums.get(event.params.id)) });
});

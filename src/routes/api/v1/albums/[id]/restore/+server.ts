import { api, dataFor, ok } from '#lib/server/api.ts';
import { albumView } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = api(async (event) => {
	const album = await dataFor(event).albums.restore(event.params.id);
	return ok({ album: albumView(album) });
});

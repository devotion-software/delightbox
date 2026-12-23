import { api, dataFor } from '#lib/server/api.ts';
import { apiError } from '#lib/server/auth/access.ts';
import { originalResponse } from '#lib/server/downloads.ts';
import type { RequestHandler } from './$types';

/** The photographer's own original: a redirect to a 15-minute link. */
export const GET: RequestHandler = api(async (event) => {
	const data = dataFor(event);
	const album = await data.albums.get(event.params.id);
	if (album.takenDownAt) return apiError(403, 'taken_down');
	return originalResponse(await data.photos.get(album.id, event.params.photoId));
});

import { api, jsonBody } from '#lib/server/api.ts';
import { addFavourite, favouriteBody, removeFavourite } from '#lib/server/favourites.ts';
import { withGallery } from '#lib/server/gallery-api.ts';
import type { RequestHandler } from './$types';

/**
 * Adds a photo to this visitor's favourites. The first one without an invited email needs
 * `{ name }` (400 name_needed otherwise) and sets the album's favourites cookie.
 */
export const PUT: RequestHandler = api(async (event) => {
	// The body is optional: a plain PUT adds to an existing list.
	const body = event.request.headers.has('content-type')
		? await jsonBody(event.request, favouriteBody)
		: {};
	return withGallery(event, (gallery, key, visitor) =>
		addFavourite(event, gallery, key, visitor, event.params.photoId, body.name)
	);
});

export const DELETE: RequestHandler = (event) =>
	withGallery(event, (gallery, key, visitor) =>
		removeFavourite(event, gallery, key, visitor, event.params.photoId)
	);

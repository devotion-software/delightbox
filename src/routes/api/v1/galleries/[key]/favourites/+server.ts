import { api, jsonBody } from '#lib/server/api.ts';
import { favouritesFor, renameFavourites } from '#lib/server/favourites.ts';
import { withGallery } from '#lib/server/gallery-api.ts';
import { z } from 'zod';
import type { RequestHandler } from './$types';

/** This visitor's favourites in the gallery, or null when the album has them off. */
export const GET: RequestHandler = (event) =>
	withGallery(event, async (gallery, key, visitor) => ({
		favourites: await favouritesFor(event, gallery, key, visitor)
	}));

/** Changes the name on this visitor's list (not for invited clients: theirs is their email). */
export const PATCH: RequestHandler = api(async (event) => {
	const body = await jsonBody(event.request, z.object({ name: z.string().max(200) }).strict());
	return withGallery(event, (gallery, key, visitor) =>
		renameFavourites(event, gallery, key, visitor, body.name)
	);
});

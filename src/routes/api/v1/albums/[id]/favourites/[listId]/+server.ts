import { api, dataFor, noContent } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

/** Removes one client's list. They can start again; an invited client's follows their email. */
export const DELETE: RequestHandler = api(async (event) => {
	await dataFor(event).favourites.delete(event.params.id, event.params.listId);
	return noContent();
});

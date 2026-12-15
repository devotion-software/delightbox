import { api, dataFor, ok } from '#lib/server/api.ts';
import { deletedAlbumView } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

/** Deleted albums that can still be restored (30 days). */
export const GET: RequestHandler = api(async (event) => {
	const albums = await dataFor(event).albums.listDeleted();
	return ok({ albums: albums.map(deletedAlbumView) });
});

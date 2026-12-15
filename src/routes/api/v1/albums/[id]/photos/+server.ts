import { api, dataFor, ok } from '#lib/server/api.ts';
import { ownerPhotos } from '#lib/server/photo-links.ts';
import type { RequestHandler } from './$types';

/** The album's photos with thumbnail and preview links that expire after an hour. */
export const GET: RequestHandler = api(async (event) =>
	ok(await ownerPhotos(dataFor(event), event.params.id))
);

import { api, dataFor, ok } from '#lib/server/api.ts';
import { ownerPhotos } from '#lib/server/served-photos.ts';
import type { RequestHandler } from './$types';

/** The album's photos with thumbnail and preview links (valid until linksExpireAt). */
export const GET: RequestHandler = api(async (event) =>
	ok(await ownerPhotos(dataFor(event), event.params.id))
);

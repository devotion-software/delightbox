import { api, noContent, uploadsFor } from '#lib/server/api.ts';
import { uploadInAlbum } from '#lib/server/upload-route.ts';
import type { RequestHandler } from './$types';

/** Cancels an unfinished upload and removes whatever arrived. */
export const DELETE: RequestHandler = api(async (event) => {
	await uploadsFor(event).cancel(await uploadInAlbum(event));
	return noContent();
});

import { api, noContent, uploadsFor } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

/** Stops an unfinished print JPEG upload and removes whatever arrived. */
export const POST: RequestHandler = api(async (event) => {
	await uploadsFor(event).cancelPrintJpeg(event.params.id, event.params.photoId);
	return noContent();
});

import { api, dataFor, inputs, jsonBody, noContent } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

/** Reorders or moves photos: into a folder (or none), before another photo or at the end. */
export const POST: RequestHandler = api(async (event) => {
	const input = await jsonBody(event.request, inputs.placePhotos);
	await dataFor(event).photos.place(event.params.id, input);
	return noContent();
});

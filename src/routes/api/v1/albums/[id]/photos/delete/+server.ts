import { api, inputs, jsonBody, noContent, uploadsFor } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

/** Deletes photos and their files for good. All must be in this album, or none is deleted. */
export const POST: RequestHandler = api(async (event) => {
	const { photoIds } = await jsonBody(event.request, inputs.photoIds);
	await uploadsFor(event).deletePhotos(event.params.id, photoIds);
	return noContent();
});

import { api, inputs, jsonBody, ok, uploadsFor } from '#lib/server/api.ts';
import { uploadInAlbum } from '#lib/server/upload-route.ts';
import type { RequestHandler } from './$types';

/** Upload links for parts of a large original (up to 100 at a time). */
export const POST: RequestHandler = api(async (event) => {
	const { partNumbers } = await jsonBody(event.request, inputs.partNumbers);
	const parts = await uploadsFor(event).partLinks(await uploadInAlbum(event), partNumbers);
	return ok({ parts });
});

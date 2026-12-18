import { api, inputs, jsonBody, noContent, ok, uploadsFor } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

/**
 * Starts uploading a print JPEG for a photo (18 Dec 2026): the JPEG prints are cut from instead
 * of the original. Send it to the returned link as image/jpeg, then call complete. It counts
 * towards storage, so the spending cap and card checks apply (409, as for uploads).
 */
export const POST: RequestHandler = api(async (event) => {
	const input = await jsonBody(event.request, inputs.startPrintJpeg);
	const upload = await uploadsFor(event).startPrintJpeg(
		event.params.id,
		event.params.photoId,
		input
	);
	return ok({ upload }, 201);
});

/** Removes the photo's print JPEG. */
export const DELETE: RequestHandler = api(async (event) => {
	await uploadsFor(event).removePrintJpeg(event.params.id, event.params.photoId);
	return noContent();
});

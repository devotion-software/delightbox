import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

/**
 * Per-file selling (18 Dec 2026): whether photos can be downloaded (free or bought, as the
 * album says) and offered for prints. All must be in this album, or none changes.
 */
export const POST: RequestHandler = api(async (event) => {
	const { photoIds, ...values } = await jsonBody(event.request, inputs.photoSelling);
	const changed = await dataFor(event).photos.setSelling(event.params.id, photoIds, values);
	return ok({ changed });
});

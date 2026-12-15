import { apiError } from '#lib/server/auth/access.ts';
import { api, dataFor, inputs, jsonBody, noContent, ok } from '#lib/server/api.ts';
import { updateWatermark, watermarkView } from '#lib/server/watermarks.ts';
import type { RequestHandler } from './$types';

/** Any change makes the albums using it remake their watermarked copies. */
export const PATCH: RequestHandler = api(async (event) => {
	const body = await jsonBody(event.request, inputs.updateWatermark);
	const row = await updateWatermark(event.locals.photographerId!, event.params.id, body);
	const counts = await dataFor(event).watermarks.albumCounts();
	return ok({ watermark: watermarkView(row, counts.get(row.id)) });
});

/** Refused (409 `in_use`, with the albums) while any album uses it, deleted ones included. */
export const DELETE: RequestHandler = api(async (event) => {
	const data = dataFor(event);
	const albums = await data.watermarks.usage(event.params.id);
	if (albums.length)
		return apiError(409, 'in_use', {
			message: 'Albums use this watermark. Choose another for them first.',
			albums: albums.map((a) => ({ id: a.id, title: a.title, deleted: a.deletedAt !== null }))
		});
	await data.watermarks.delete(event.params.id);
	return noContent();
});

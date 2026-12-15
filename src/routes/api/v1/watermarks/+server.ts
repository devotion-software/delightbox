import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import { createWatermark, watermarkView } from '#lib/server/watermarks.ts';
import type { RequestHandler } from './$types';

// Watermarks (step 19). Albums choose one through PATCH /api/v1/albums/{id} (`watermarkId`).

export const GET: RequestHandler = api(async (event) => {
	const data = dataFor(event);
	const [rows, counts] = await Promise.all([data.watermarks.list(), data.watermarks.albumCounts()]);
	return ok({ watermarks: rows.map((w) => watermarkView(w, counts.get(w.id))) });
});

/** A text watermark, or a logo one (it keeps its own copy of the current Branding logo). */
export const POST: RequestHandler = api(async (event) => {
	const body = await jsonBody(event.request, inputs.createWatermark);
	const row = await createWatermark(event.locals.photographerId!, body);
	return ok({ watermark: watermarkView(row) }, 201);
});

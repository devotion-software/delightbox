import { api, dataFor, inputs, jsonBody, noContent, ok } from '#lib/server/api.ts';
import { fontView } from '#lib/server/branding.ts';
import { NotFoundError } from '#lib/server/data/index.ts';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = api(async (event) => {
	const { name } = await jsonBody(event.request, inputs.fontName);
	const data = dataFor(event);
	await data.fonts.rename(event.params.id, name);
	const row = (await data.fonts.list()).find((f) => f.id === event.params.id);
	if (!row) throw new NotFoundError('Font');
	return ok({ font: fontView(row) });
});

/** Designs and presets that used the font switch to a library font (Playfair Display, Inter). */
export const DELETE: RequestHandler = api(async (event) => {
	await dataFor(event).fonts.delete(event.params.id);
	return noContent();
});

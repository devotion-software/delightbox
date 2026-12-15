import { api, dataFor, inputs, jsonBody, noContent } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

export const PATCH: RequestHandler = api(async (event) => {
	const { name } = await jsonBody(event.request, inputs.presetName);
	await dataFor(event).presets.rename(event.params.id, name);
	return noContent();
});

/** Albums made from a preset keep their own copy of its design. */
export const DELETE: RequestHandler = api(async (event) => {
	await dataFor(event).presets.delete(event.params.id);
	return noContent();
});

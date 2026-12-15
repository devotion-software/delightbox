import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

/** Replaces the album's design. Every value is checked (CLAUDE.md rule 5). */
export const PUT: RequestHandler = api(async (event) => {
	const design = await jsonBody(event.request, inputs.design);
	const data = dataFor(event);
	await data.albums.setDesign(event.params.id, design);
	return ok({ design: (await data.albums.get(event.params.id)).design });
});

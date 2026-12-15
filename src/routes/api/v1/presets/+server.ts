import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import { presetView } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = api(async (event) => {
	const presets = await dataFor(event).presets.list();
	return ok({ presets: presets.map(presetView) });
});

/** Saves a design under a name, to start new albums from or apply in the editor. */
export const POST: RequestHandler = api(async (event) => {
	const { name, design } = await jsonBody(event.request, inputs.preset);
	const data = dataFor(event);
	const id = await data.presets.create(name, design);
	const created = (await data.presets.list()).find((p) => p.id === id)!;
	return ok({ preset: presetView(created) }, 201);
});

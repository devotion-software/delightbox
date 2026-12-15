import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import { folderView } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = api(async (event) => {
	const folders = await dataFor(event).folders.list(event.params.id);
	return ok({ folders: folders.map(folderView) });
});

export const POST: RequestHandler = api(async (event) => {
	const { name } = await jsonBody(event.request, inputs.folderName);
	const folder = await dataFor(event).folders.create(event.params.id, name);
	return ok({ folder: folderView(folder) }, 201);
});

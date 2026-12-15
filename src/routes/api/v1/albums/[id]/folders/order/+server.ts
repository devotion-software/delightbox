import { api, dataFor, inputs, jsonBody, noContent } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

/** Sets the folder order. The list must be exactly the album's folders. */
export const PUT: RequestHandler = api(async (event) => {
	const { folderIds } = await jsonBody(event.request, inputs.folderOrder);
	await dataFor(event).folders.reorder(event.params.id, folderIds);
	return noContent();
});

import { NotFoundError } from '#lib/server/data/index.ts';
import { api, dataFor, inputs, jsonBody, noContent, ok } from '#lib/server/api.ts';
import { folderView } from '#lib/server/views.ts';
import type { RequestEvent, RequestHandler } from './$types';

/** The folder must be in the album named in the URL, not just owned by this photographer. */
async function folderInAlbum(event: RequestEvent) {
	const folders = await dataFor(event).folders.list(event.params.id);
	const folder = folders.find((f) => f.id === event.params.folderId);
	if (!folder) throw new NotFoundError('Folder');
	return folder;
}

export const PATCH: RequestHandler = api(async (event) => {
	const { name } = await jsonBody(event.request, inputs.folderName);
	const folder = await folderInAlbum(event);
	await dataFor(event).folders.rename(folder.id, name);
	return ok({ folder: folderView({ ...folder, name: name.trim() }) });
});

/** The folder's photos stay in the album, at the end of the unfoldered section. */
export const DELETE: RequestHandler = api(async (event) => {
	const folder = await folderInAlbum(event);
	await dataFor(event).folders.delete(folder.id);
	return noContent();
});

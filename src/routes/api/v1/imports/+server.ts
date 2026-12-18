import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import { albumView } from '#lib/server/views.ts';
import type { PrepareImportInput } from '#lib/server/data/imports.ts';
import type { RequestHandler } from './$types';

/** Finds or makes the album for an import and its folders (owner, 18 Dec 2026). */
export const POST: RequestHandler = api(async (event) => {
	const input = await jsonBody(event.request, inputs.prepareImport);
	const result = await dataFor(event).imports.prepare(input as PrepareImportInput);
	return ok(
		{ album: albumView(result.album), created: result.created, folders: result.folders },
		result.created ? 201 : 200
	);
});

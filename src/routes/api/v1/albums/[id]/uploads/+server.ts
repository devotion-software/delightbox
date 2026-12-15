import type { StartUploadInput } from '#lib/server/data/index.ts';
import { api, dataFor, inputs, jsonBody, ok, uploadsFor } from '#lib/server/api.ts';
import { pendingUploadView } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

/** Unfinished uploads, so a client can match files dropped again and carry on. */
export const GET: RequestHandler = api(async (event) => {
	const rows = await dataFor(event).uploads.listPending(event.params.id);
	return ok({ uploads: rows.map(pendingUploadView) });
});

/** Starts an upload (201), or returns the unfinished one for the same file (200). */
export const POST: RequestHandler = api(async (event) => {
	const input = await jsonBody(event.request, inputs.startUpload);
	const upload = await uploadsFor(event).start(event.params.id, input as StartUploadInput);
	return ok({ upload }, upload.resumed ? 200 : 201);
});

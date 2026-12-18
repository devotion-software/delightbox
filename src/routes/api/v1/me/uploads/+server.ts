import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

/** Upload settings: the metadata new albums remove from files (17 Dec 2026). */
export const GET: RequestHandler = api(async (event) =>
	ok({ metadataRemove: await dataFor(event).photographer.metadataDefault() })
);

/** Changes the default for new albums; existing albums keep their own choice. */
export const PUT: RequestHandler = api(async (event) => {
	const input = await jsonBody(event.request, inputs.uploadSettings);
	const metadataRemove = await dataFor(event).photographer.setMetadataDefault(input.metadataRemove);
	return ok({ metadataRemove });
});

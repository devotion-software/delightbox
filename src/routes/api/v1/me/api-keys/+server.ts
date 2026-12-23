import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import { newApiKey } from '#lib/server/api-keys.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = api(async (event) =>
	ok({ apiKeys: await dataFor(event).apiKeys.list() })
);

/** Makes a read-only key. `token` is in this answer only; just its hash is stored. */
export const POST: RequestHandler = api(async (event) => {
	const { name } = await jsonBody(event.request, inputs.apiKeyName);
	const { token, ...stored } = newApiKey();
	const apiKey = await dataFor(event).apiKeys.create({ name, ...stored });
	return ok({ apiKey, token }, 201);
});

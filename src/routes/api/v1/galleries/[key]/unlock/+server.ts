import { api, inputs, jsonBody } from '#lib/server/api.ts';
import { unlockWithSecret } from '#lib/server/client-unlock.ts';
import { unlockResponse } from '#lib/server/unlock-api.ts';
import type { RequestHandler } from './$types';

/** A PIN or password for a protected gallery. On success, sets the album's session cookie. */
export const POST: RequestHandler = api(async (event) => {
	const body = await jsonBody(event.request, inputs.unlock);
	return unlockResponse(await unlockWithSecret(event, event.params.key, body));
});

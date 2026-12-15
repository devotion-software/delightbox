import { api, inputs, jsonBody } from '#lib/server/api.ts';
import { verifyCode } from '#lib/server/client-unlock.ts';
import { unlockResponse } from '#lib/server/unlock-api.ts';
import type { RequestHandler } from './$types';

/** The emailed code. On success, sets the album's session cookie. */
export const POST: RequestHandler = api(async (event) => {
	const { email, code } = await jsonBody(event.request, inputs.codeVerify);
	return unlockResponse(await verifyCode(event, event.params.key, email, code));
});

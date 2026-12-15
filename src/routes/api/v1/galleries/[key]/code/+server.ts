import { api, inputs, jsonBody } from '#lib/server/api.ts';
import { requestCode } from '#lib/server/client-unlock.ts';
import { unlockResponse } from '#lib/server/unlock-api.ts';
import type { RequestHandler } from './$types';

/**
 * An invited client asks for a code. Always 202, whether or not the address is invited, so
 * the list cannot be found out. Only invited addresses get an email.
 */
export const POST: RequestHandler = api(async (event) => {
	const { email } = await jsonBody(event.request, inputs.codeRequest);
	const outcome = await requestCode(event, event.params.key, email);
	return outcome.ok ? new Response(null, { status: 202 }) : unlockResponse(outcome);
});

import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import { sendGallery } from '#lib/server/gallery-mail.ts';
import type { RequestHandler } from './$types';

/**
 * Email the gallery's link to up to 50 people. Uses the saved wording unless a subject or
 * message is given. Replies go to the photographer's sign-in email.
 */
export const POST: RequestHandler = api(async (event) => {
	const input = await jsonBody(event.request, inputs.sendGallery);
	const result = await sendGallery(dataFor(event), event.params.id, input, {
		origin: event.url.origin,
		replyTo: event.locals.user!.email
	});
	return ok(result, 202);
});

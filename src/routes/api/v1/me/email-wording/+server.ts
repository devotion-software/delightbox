import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

/** The default subject and message for gallery emails ({album}, {studio} and {date} are filled in). */
export const GET: RequestHandler = api(async (event) =>
	ok({ wording: await dataFor(event).photographer.emailWording() })
);

export const PUT: RequestHandler = api(async (event) => {
	const input = await jsonBody(event.request, inputs.emailWording);
	const data = dataFor(event);
	await data.photographer.setEmailWording(input);
	return ok({ wording: await data.photographer.emailWording() });
});

/** Back to the default wording. */
export const DELETE: RequestHandler = api(async (event) => {
	const data = dataFor(event);
	await data.photographer.setEmailWording(null);
	return ok({ wording: await data.photographer.emailWording() });
});

import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import { accessView } from '#lib/server/access-view.ts';
import type { RequestHandler } from './$types';

/** Who can open the album. Never returns a PIN, password or link made earlier. */
export const GET: RequestHandler = api(async (event) =>
	ok(await accessView(dataFor(event), event.params.id, event.url.origin))
);

/**
 * Choose the access mode. A new PIN or invite link is returned once. Changing the mode or a
 * secret signs every client out of this album.
 */
export const PUT: RequestHandler = api(async (event) => {
	const input = await jsonBody(event.request, inputs.access);
	const data = dataFor(event);
	// The data layer checks the mode and every value.
	const made = await data.access.set(
		event.params.id,
		input as Parameters<typeof data.access.set>[1]
	);
	return ok(await accessView(data, event.params.id, event.url.origin, made));
});

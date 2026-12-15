import { api, dataFor, noContent } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

/** Removes an address and signs that person out of the album. */
export const DELETE: RequestHandler = api(async (event) => {
	await dataFor(event).access.removeInvite(event.params.id, event.params.inviteId);
	return noContent();
});

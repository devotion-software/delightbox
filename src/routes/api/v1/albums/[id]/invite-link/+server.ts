import { api, dataFor, noContent, ok } from '#lib/server/api.ts';
import { inviteLinkPath } from '#lib/server/gallery-access.ts';
import type { RequestHandler } from './$types';

/** A new private link, returned once. The old link stops working and its users are signed out. */
export const POST: RequestHandler = api(async (event) => {
	const token = await dataFor(event).access.newInviteLink(event.params.id);
	return ok({ inviteLink: event.url.origin + inviteLinkPath(token) }, 201);
});

/** Switches the private link off and signs its users out. */
export const DELETE: RequestHandler = api(async (event) => {
	await dataFor(event).access.disableInviteLink(event.params.id);
	return noContent();
});

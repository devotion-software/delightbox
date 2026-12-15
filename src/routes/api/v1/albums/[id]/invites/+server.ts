import { api, dataFor, inputs, jsonBody, ok } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

const view = (rows: { id: string; email: string; createdAt: Date }[]) => ({
	invites: rows.map((i) => ({ id: i.id, email: i.email, createdAt: i.createdAt.toISOString() }))
});

/** Addresses allowed into an "invite only, named emails" album. */
export const GET: RequestHandler = api(async (event) =>
	ok(view(await dataFor(event).access.listInvites(event.params.id)))
);

/** Adds addresses (already listed ones are skipped). Sends no email: clients ask for a code. */
export const POST: RequestHandler = api(async (event) => {
	const { emails } = await jsonBody(event.request, inputs.invites);
	return ok(view(await dataFor(event).access.addInvites(event.params.id, emails)));
});

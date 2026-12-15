import { api, dataFor, ok } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

/** Who the gallery was emailed to, newest first. */
export const GET: RequestHandler = api(async (event) => {
	const rows = await dataFor(event).galleryEmails.list(event.params.id);
	return ok({
		sent: rows.map((r) => ({
			id: r.id,
			email: r.email,
			status: r.status,
			createdAt: r.createdAt.toISOString()
		}))
	});
});

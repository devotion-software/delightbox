import { api, dataFor, noContent } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

/** The key stops working at once. */
export const DELETE: RequestHandler = api(async (event) => {
	await dataFor(event).apiKeys.delete(event.params.id);
	return noContent();
});

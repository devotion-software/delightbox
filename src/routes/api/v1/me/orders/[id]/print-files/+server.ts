import { api } from '#lib/server/api.ts';
import { printFilesResponse } from '#lib/server/print-download.ts';
import type { RequestHandler } from './$types';

/**
 * A zip of the order's prints, each cut from the clean original at full size as the client
 * chose it, with order.txt (step 34). Made as it downloads, so it has no length and cannot
 * resume.
 */
export const GET: RequestHandler = api(async ({ locals, params }) =>
	printFilesResponse(locals.photographerId!, params.id)
);

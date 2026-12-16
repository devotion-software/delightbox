import { api, ok } from '#lib/server/api.ts';
import { forPhotographer } from '#lib/server/data/index.ts';
import { photographerOrderView } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

/** The photographer's orders, newest first (step 29). ?album= for one album's. */
export const GET: RequestHandler = api(async ({ locals, url }) => {
	const albumId = url.searchParams.get('album') ?? undefined;
	const orders = await forPhotographer(locals.photographerId!).orders.list(albumId);
	return ok({ orders: orders.map(photographerOrderView) });
});

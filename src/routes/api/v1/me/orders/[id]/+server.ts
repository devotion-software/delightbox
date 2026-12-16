import { api, ok } from '#lib/server/api.ts';
import { forPhotographer } from '#lib/server/data/index.ts';
import { photographerOrderView } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

/** One of the photographer's orders (step 29). */
export const GET: RequestHandler = api(async ({ locals, params }) =>
	ok({
		order: photographerOrderView(
			await forPhotographer(locals.photographerId!).orders.get(params.id)
		)
	})
);

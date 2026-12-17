import { api, jsonBody, ok } from '#lib/server/api.ts';
import { forPhotographer } from '#lib/server/data/index.ts';
import { orders } from '#lib/server/stripe.ts';
import { photographerOrderView } from '#lib/server/views.ts';
import { z } from 'zod';
import type { RequestHandler } from './$types';

/** One of the photographer's orders (step 29). */
export const GET: RequestHandler = api(async ({ locals, params }) =>
	ok({
		order: photographerOrderView(
			await forPhotographer(locals.photographerId!).orders.get(params.id)
		)
	})
);

/** Corrects the tracking of a sent order (step 34). The buyer is not emailed again. */
export const PATCH: RequestHandler = api(async ({ locals, params, request }) => {
	const input = await jsonBody(
		request,
		z.strictObject({ tracking: z.string().max(1000).nullable() })
	);
	return ok({
		order: photographerOrderView(await orders.setTracking(locals.photographerId!, params.id, input))
	});
});

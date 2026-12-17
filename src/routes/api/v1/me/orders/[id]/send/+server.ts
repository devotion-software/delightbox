import { api, jsonBody, ok } from '#lib/server/api.ts';
import { orders } from '#lib/server/stripe.ts';
import { photographerOrderView } from '#lib/server/views.ts';
import { z } from 'zod';
import type { RequestHandler } from './$types';

/** The prints are posted: Sent, with optional tracking, and the buyer is emailed (step 34). */
export const POST: RequestHandler = api(async ({ locals, params, request }) => {
	const input = await jsonBody(
		request,
		z.strictObject({ tracking: z.string().max(1000).nullable().optional() })
	);
	return ok({
		order: photographerOrderView(await orders.send(locals.photographerId!, params.id, input))
	});
});

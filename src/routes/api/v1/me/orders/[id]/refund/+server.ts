import { api, ok } from '#lib/server/api.ts';
import { orders } from '#lib/server/stripe.ts';
import { photographerOrderView } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

/** Refunds a paid order in full (through Stripe when paid online); downloads lock and the buyer is emailed (step 29). */
export const POST: RequestHandler = api(async ({ locals, params }) =>
	ok({ order: photographerOrderView(await orders.refund(locals.photographerId!, params.id)) })
);

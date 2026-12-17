import { api, ok } from '#lib/server/api.ts';
import { orders } from '#lib/server/stripe.ts';
import { photographerOrderView } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

/** Starts on an order's prints: Paid → In progress, and the buyer is emailed (step 34). */
export const POST: RequestHandler = api(async ({ locals, params }) =>
	ok({ order: photographerOrderView(await orders.start(locals.photographerId!, params.id)) })
);

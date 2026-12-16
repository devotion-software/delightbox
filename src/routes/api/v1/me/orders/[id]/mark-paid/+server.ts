import { api, ok } from '#lib/server/api.ts';
import { orders } from '#lib/server/stripe.ts';
import { photographerOrderView } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

/** Marks an order paid that was paid the photographer's own way: downloads unlock and the buyer is emailed (step 29). */
export const POST: RequestHandler = api(async ({ locals, params }) =>
	ok({ order: photographerOrderView(await orders.markPaid(locals.photographerId!, params.id)) })
);

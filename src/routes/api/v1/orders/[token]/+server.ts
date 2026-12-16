import { withOrder } from '#lib/server/order-api.ts';
import { orderView } from '#lib/server/order-view.ts';
import type { RequestHandler } from './$types';

/** A buyer's order by its private token (step 28): status, items and, once paid, downloads. */
export const GET: RequestHandler = (event) =>
	withOrder(event, async (order, token) => ({ order: await orderView(order, token) }));

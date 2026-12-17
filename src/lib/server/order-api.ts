import type { RequestEvent } from '@sveltejs/kit';
import { apiError } from './auth/access.ts';
import type { OrderWithItems } from './data/orders.ts';
import { GALLERY_HEADERS } from './gallery-api.ts';
import { tooManyRequests } from './limits.ts';
import { checkLimit } from './rate-limit.ts';
import { orders } from './stripe.ts';

// The buyer's private order link (step 28): the token in the address is the only key, stored
// hashed. Links that do not exist count as guesses, limited per IP like gallery keys.

export type OrderAccess =
	| { status: 'open'; order: OrderWithItems; token: string }
	| { status: 'missing' }
	| { status: 'limited'; retryAfterSeconds: number };

/** The access check for one order request. */
export async function orderFor(
	event: Pick<RequestEvent, 'getClientAddress' | 'params'>,
	token = event.params.token ?? ''
): Promise<OrderAccess> {
	// Every order request counts, like gallery views: an unconfirmed order asks Stripe.
	const view = await checkLimit('orderView', { ip: event.getClientAddress() });
	if (!view.allowed) return { status: 'limited', ...view };
	const order = await orders.open(token);
	if (order) return { status: 'open', order, token };
	const guess = await checkLimit('orderTokenGuess', { ip: event.getClientAddress() });
	return guess.allowed ? { status: 'missing' } : { status: 'limited', ...guess };
}

/** Runs `handler` for an order found by its token; any other outcome is an error response. */
export async function withOrder(
	event: Pick<RequestEvent, 'getClientAddress' | 'params'>,
	handler: (order: OrderWithItems, token: string) => Promise<unknown>
) {
	const access = await orderFor(event);
	if (access.status === 'limited') return tooManyRequests(access);
	if (access.status === 'missing') return apiError(404, 'not_found');
	const body = await handler(access.order, access.token);
	if (body instanceof Response) {
		for (const [name, value] of Object.entries(GALLERY_HEADERS)) body.headers.set(name, value);
		return body;
	}
	return Response.json(body, { headers: GALLERY_HEADERS });
}

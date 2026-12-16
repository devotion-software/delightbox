import { json } from '@sveltejs/kit';
import { stripeEvents } from '#lib/server/data/index.ts';
import { orders, sellerGateway } from '#lib/server/stripe.ts';
import type { RequestHandler } from './$types';

/**
 * Payment events from photographers' own Stripe accounts (step 28, CLAUDE.md rule 7): their
 * own endpoint and signing secret. The signature is checked against the raw body first; each
 * event is applied once; a failure answers 500 and Stripe sends it again.
 */
export const POST: RequestHandler = async ({ request }) => {
	if (!sellerGateway) return json({ error: 'connect_off' }, { status: 404 });
	const signature = request.headers.get('stripe-signature');
	if (!signature) return json({ error: 'no_signature' }, { status: 400 });
	const body = await request.text();
	let event;
	try {
		event = sellerGateway.parsePaymentEvent(body, signature);
	} catch {
		return json({ error: 'bad_signature' }, { status: 400 });
	}
	if (await stripeEvents.seen(event.eventId)) return json({ received: true, duplicate: true });
	const result = await orders.handlePaymentEvent(event);
	await stripeEvents.record(event.eventId, event.type);
	return json({ received: true, result });
};

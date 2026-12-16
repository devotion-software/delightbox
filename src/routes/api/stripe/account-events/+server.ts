import { json } from '@sveltejs/kit';
import { stripeEvents } from '#lib/server/data/index.ts';
import { selling, sellerGateway } from '#lib/server/stripe.ts';
import type { RequestHandler } from './$types';

/**
 * Stripe's events about photographers' own Stripe accounts (step 26): v2 thin events, from an
 * event destination with its own signing secret. The signature is checked against the raw
 * body first. Each event only names the account: its status is read from Stripe again, so
 * events arriving late or twice change nothing. A failure answers 500 and Stripe resends.
 */
export const POST: RequestHandler = async ({ request }) => {
	if (!sellerGateway) return json({ error: 'connect_off' }, { status: 404 });
	const signature = request.headers.get('stripe-signature');
	if (!signature) return json({ error: 'no_signature' }, { status: 400 });
	const body = await request.text();
	let event;
	try {
		event = sellerGateway.parseAccountEvent(body, signature);
	} catch {
		return json({ error: 'bad_signature' }, { status: 400 });
	}
	if (await stripeEvents.seen(event.eventId)) return json({ received: true, duplicate: true });
	const result = await selling.handleAccountEvent(event);
	await stripeEvents.record(event.eventId, event.type);
	return json({ received: true, result });
};

import { json } from '@sveltejs/kit';
import { stripeEvents } from '#lib/server/data/index.ts';
import { gateway, stripeBilling } from '#lib/server/stripe.ts';
import type { RequestHandler } from './$types';

/**
 * Stripe's webhook (step 22, CLAUDE.md rule 7). The signature is checked against the raw body
 * before anything is read from it. Each event is applied once: one already recorded is
 * acknowledged and skipped. If applying it fails, the 500 makes Stripe send it again.
 */
export const POST: RequestHandler = async ({ request }) => {
	if (!gateway) return json({ error: 'billing_off' }, { status: 404 });
	const signature = request.headers.get('stripe-signature');
	if (!signature) return json({ error: 'no_signature' }, { status: 400 });
	const body = await request.text();
	let event;
	try {
		event = gateway.verifyEvent(body, signature);
	} catch {
		return json({ error: 'bad_signature' }, { status: 400 });
	}
	if (await stripeEvents.seen(event.id)) return json({ received: true, duplicate: true });
	const result = await stripeBilling.handleEvent(event);
	await stripeEvents.record(event.id, event.type);
	return json({ received: true, result });
};

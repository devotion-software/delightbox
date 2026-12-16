import Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { createStripeGateway } from './stripe-gateway.ts';

// Webhook signatures (step 22, CLAUDE.md rule 7), checked by the real gateway. Nothing here
// reaches Stripe: verifying is local.

const secret = 'whsec_test_secret';
const gateway = createStripeGateway('sk_test_not_used', secret);
const stripe = new Stripe('sk_test_not_used');

const payload = JSON.stringify({
	id: 'evt_1',
	object: 'event',
	type: 'invoice.paid',
	created: 1_900_000_000,
	data: { object: { id: 'in_1', object: 'invoice' } }
});

describe('webhook signatures', () => {
	it('accepts an event signed with our secret', () => {
		const header = stripe.webhooks.generateTestHeaderString({ payload, secret });
		const event = gateway.verifyEvent(payload, header);
		expect(event).toMatchObject({ id: 'evt_1', type: 'invoice.paid' });
	});

	it('refuses a changed body, another secret, or an old signature', () => {
		const header = stripe.webhooks.generateTestHeaderString({ payload, secret });
		expect(() => gateway.verifyEvent(payload.replace('in_1', 'in_2'), header)).toThrow();
		const other = stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_other' });
		expect(() => gateway.verifyEvent(payload, other)).toThrow();
		const old = stripe.webhooks.generateTestHeaderString({
			payload,
			secret,
			timestamp: Math.floor(Date.now() / 1000) - 3600
		});
		expect(() => gateway.verifyEvent(payload, old)).toThrow();
		expect(() => gateway.verifyEvent(payload, 'nonsense')).toThrow();
	});
});

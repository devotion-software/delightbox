import Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { createSellerGateway, readingOf } from './seller-gateway.ts';

// Photographers' Stripe accounts (step 26): account-event signatures, checked by the real SDK
// (nothing reaches Stripe), and how a v2 account's details become our status.

const secret = 'whsec_account_events';
const gateway = createSellerGateway('sk_test_not_used', secret, 'whsec_payments');
const stripe = new Stripe('sk_test_not_used');

const payload = JSON.stringify({
	id: 'evt_test_1',
	object: 'v2.core.event',
	type: 'v2.core.account[configuration.merchant].capability_status_updated',
	created: '2031-05-01T09:00:00.000Z',
	livemode: false,
	related_object: {
		id: 'acct_123',
		type: 'v2.core.account',
		url: '/v2/core/accounts/acct_123'
	}
});

describe('account-event signatures', () => {
	it('accepts a thin event signed with our secret and names its account', () => {
		const header = stripe.webhooks.generateTestHeaderString({ payload, secret });
		expect(gateway.parseAccountEvent(payload, header)).toEqual({
			eventId: 'evt_test_1',
			type: 'v2.core.account[configuration.merchant].capability_status_updated',
			accountId: 'acct_123'
		});
	});

	it('refuses a changed body, another secret, or nonsense', () => {
		const header = stripe.webhooks.generateTestHeaderString({ payload, secret });
		expect(() =>
			gateway.parseAccountEvent(payload.replace('acct_123', 'acct_999'), header)
		).toThrow();
		const other = stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_other' });
		expect(() => gateway.parseAccountEvent(payload, other)).toThrow();
		expect(() => gateway.parseAccountEvent(payload, 'nonsense')).toThrow();
	});

	it('an event about something else names no account', () => {
		const ping = JSON.stringify({
			id: 'evt_test_2',
			object: 'v2.core.event',
			type: 'v2.core.event_destination.ping',
			created: '2031-05-01T09:00:00.000Z',
			livemode: false,
			related_object: {
				id: 'ed_1',
				type: 'v2.core.event_destination',
				url: '/v2/core/event_destinations/ed_1'
			}
		});
		const header = stripe.webhooks.generateTestHeaderString({ payload: ping, secret });
		expect(gateway.parseAccountEvent(ping, header).accountId).toBeNull();
	});
});

type Account = Stripe.V2.Core.Account;
const account = (card?: string, deadline?: string, closed = false) =>
	({
		id: 'acct_1',
		closed,
		configuration: card ? { merchant: { capabilities: { card_payments: { status: card } } } } : {},
		requirements: deadline ? { summary: { minimum_deadline: { status: deadline } } } : {}
	}) as unknown as Account;

describe('payment events (steps 28 and 29)', () => {
	const event = (type: string, object: object) =>
		JSON.stringify({
			id: `evt_${type}`,
			object: 'event',
			type,
			account: 'acct_seller',
			api_version: '2026-01-01',
			created: 1_900_000_000,
			livemode: false,
			data: { object }
		});
	const signed = (body: string, key = 'whsec_payments') =>
		gateway.parsePaymentEvent(
			body,
			stripe.webhooks.generateTestHeaderString({ payload: body, secret: key })
		);

	it('reads a paid Checkout session on the photographer’s account', () => {
		const body = event('checkout.session.completed', {
			id: 'cs_1',
			object: 'checkout.session',
			client_reference_id: 'order1',
			metadata: { orderId: 'order1' },
			payment_status: 'paid',
			status: 'complete',
			payment_intent: 'pi_1'
		});
		expect(signed(body)).toMatchObject({
			accountId: 'acct_seller',
			checkout: { sessionId: 'cs_1', paid: true, paymentIntentId: 'pi_1' },
			chargeRefunded: null
		});
	});

	it('reads the address Stripe collected for prints (step 33)', () => {
		const body = event('checkout.session.completed', {
			id: 'cs_2',
			object: 'checkout.session',
			metadata: { orderId: 'order2' },
			payment_status: 'paid',
			status: 'complete',
			payment_intent: 'pi_2',
			collected_information: {
				business_name: null,
				individual_name: null,
				shipping_details: {
					name: 'Priya Shah',
					address: {
						line1: '12 Orchard Lane',
						line2: '',
						city: 'Bristol',
						state: 'Avon',
						postal_code: 'BS1 4DJ',
						country: 'GB'
					}
				}
			},
			shipping_cost: { amount_total: 350, amount_subtotal: 350, amount_tax: 0 }
		});
		expect(signed(body).checkout?.shipping).toEqual({
			name: 'Priya Shah',
			line1: '12 Orchard Lane',
			line2: null,
			city: 'Bristol',
			county: 'Avon',
			postcode: 'BS1 4DJ',
			country: 'GB'
		});
		// Downloads only: no address asked for.
		const plain = event('checkout.session.completed', {
			id: 'cs_3',
			object: 'checkout.session',
			payment_status: 'paid',
			status: 'complete',
			collected_information: null
		});
		expect(signed(plain).checkout?.shipping).toBeNull();
	});

	it('reads a refunded charge, in full or in part', () => {
		const charge = (amount_refunded: number, refunded: boolean) =>
			event('charge.refunded', {
				id: 'ch_1',
				object: 'charge',
				amount: 600,
				amount_refunded,
				refunded,
				payment_intent: 'pi_1'
			});
		expect(signed(charge(600, true)).chargeRefunded).toEqual({
			paymentIntentId: 'pi_1',
			amountPence: 600,
			refundedPence: 600,
			full: true
		});
		expect(signed(charge(200, false)).chargeRefunded).toMatchObject({
			full: false,
			refundedPence: 200
		});
	});

	it('reads a failed refund', () => {
		const body = event('refund.failed', {
			id: 're_1',
			object: 'refund',
			status: 'failed',
			payment_intent: 'pi_1'
		});
		expect(signed(body).refundFailed).toEqual({ refundId: 're_1', paymentIntentId: 'pi_1' });
	});

	it('refuses the account-events secret or a changed body', () => {
		const body = event('charge.refunded', { id: 'ch_1', object: 'charge' });
		expect(() => signed(body, secret)).toThrow();
		const header = stripe.webhooks.generateTestHeaderString({
			payload: body,
			secret: 'whsec_payments'
		});
		expect(() => gateway.parsePaymentEvent(body.replace('ch_1', 'ch_2'), header)).toThrow();
	});
});

describe('account status', () => {
	it.each([
		[undefined, undefined, 'details_needed', false],
		[undefined, 'currently_due', 'details_needed', true],
		['pending', undefined, 'pending', false],
		['pending', 'currently_due', 'details_needed', true],
		['active', undefined, 'active', false],
		['active', 'eventually_due', 'active', false],
		['active', 'past_due', 'active', true],
		['restricted', 'past_due', 'restricted', true],
		['rejected', undefined, 'restricted', false],
		['unsupported', undefined, 'restricted', false]
	])('card %s, details %s → %s', (card, deadline, status, detailsDue) => {
		expect(readingOf(account(card, deadline))).toEqual({ status, detailsDue, closed: false });
	});

	it('notices a closed account', () => {
		expect(readingOf(account('active', undefined, true)).closed).toBe(true);
	});
});

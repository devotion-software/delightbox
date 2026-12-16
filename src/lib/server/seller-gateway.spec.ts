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

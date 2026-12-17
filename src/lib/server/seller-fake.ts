/* eslint-disable @typescript-eslint/require-await -- the fake keeps the gateway's async signatures */
import type { Shipping } from '../orders.ts';
import type {
	CheckoutState,
	OrderCheckout,
	SellerAccountReading,
	SellerGateway
} from './seller-gateway.ts';

// An in-memory Stripe for photographers' accounts (step 26). Tests set each account's state as
// Stripe would after sign-up, and send account events.

/** An address as Stripe's page would collect it. */
export const SAMPLE_ADDRESS: Shipping = {
	name: 'Priya Shah',
	line1: '12 Orchard Lane',
	line2: null,
	city: 'Bristol',
	county: null,
	postcode: 'BS1 4DJ',
	country: 'GB'
};

export function createFakeSeller() {
	let n = 0;
	// Unique across fakes: the test database keeps earlier tests' Stripe IDs.
	const run = Math.random().toString(36).slice(2, 10);
	const accounts = new Map<
		string,
		SellerAccountReading & { photographerId: string; email: string }
	>();
	const byKey = new Map<string, string>();
	const links: { accountId: string; refreshUrl: string; returnUrl: string }[] = [];
	const checkouts = new Map<string, OrderCheckout & CheckoutState>();
	/** Set to make the next Checkout page fail to open. */
	const settings = { failCheckout: false, failRefund: false };
	const refunds: {
		refundId: string;
		accountId: string;
		paymentIntentId: string;
		orderId: string;
		idempotencyKey: string;
	}[] = [];

	const gateway: SellerGateway = {
		async createAccount({ photographerId, email, idempotencyKey }) {
			const known = byKey.get(idempotencyKey);
			if (known) return known;
			const id = `acct_${run}${++n}`;
			byKey.set(idempotencyKey, id);
			accounts.set(id, {
				photographerId,
				email,
				status: 'details_needed',
				detailsDue: true,
				closed: false
			});
			return id;
		},
		async onboardingLink(accountId, urls) {
			links.push({ accountId, ...urls });
			return `https://connect.stripe.test/setup/${accountId}`;
		},
		async readAccount(accountId) {
			const a = accounts.get(accountId);
			if (!a) throw new Error(`No such account: ${accountId}`);
			return { status: a.status, detailsDue: a.detailsDue, closed: a.closed };
		},
		parseAccountEvent() {
			throw new Error('Use the real gateway to test signatures');
		},
		async createCheckout(input) {
			if (settings.failCheckout) throw new Error('Stripe is unavailable');
			const sessionId = `cs_${run}${++n}`;
			checkouts.set(sessionId, {
				...input,
				sessionId,
				paid: false,
				expired: false,
				paymentIntentId: null,
				shipping: null
			});
			return { sessionId, url: `https://checkout.stripe.test/${sessionId}` };
		},
		async readCheckout(accountId, sessionId) {
			const c = checkouts.get(sessionId);
			if (!c || c.accountId !== accountId) throw new Error(`No such session: ${sessionId}`);
			return state(c);
		},
		parsePaymentEvent() {
			throw new Error('Use the real gateway to test signatures');
		},
		async refund(input) {
			if (settings.failRefund) throw new Error('Stripe is unavailable');
			// Like Stripe's idempotency key: the same order gets the same refund.
			const earlier = refunds.find((r) => r.idempotencyKey === input.idempotencyKey);
			if (earlier) return { refundId: earlier.refundId, status: 'pending' };
			const refundId = `re_${run}${++n}`;
			refunds.push({ refundId, ...input });
			return { refundId, status: 'pending' };
		}
	};

	const state = (c: CheckoutState): CheckoutState => ({
		sessionId: c.sessionId,
		orderId: c.orderId,
		paid: c.paid,
		expired: c.expired,
		paymentIntentId: c.paymentIntentId,
		shipping: c.shipping
	});

	return {
		gateway,
		accounts,
		links,
		checkouts,
		settings,
		refunds,
		/** The buyer pays on Stripe's page, giving an address when it asks for one (prints). */
		pay(sessionId: string, shipping: Shipping = SAMPLE_ADDRESS) {
			const c = checkouts.get(sessionId)!;
			c.paid = true;
			c.paymentIntentId = `pi_${sessionId}`;
			if (c.postagePence !== null) c.shipping = shipping;
			return state(c);
		},
		/** Stripe's page expires unpaid. */
		expire(sessionId: string) {
			const c = checkouts.get(sessionId)!;
			c.expired = true;
			return state(c);
		},
		/** What Stripe would report after the photographer's sign-up. */
		set(accountId: string, reading: Partial<SellerAccountReading>) {
			Object.assign(accounts.get(accountId)!, reading);
		}
	};
}

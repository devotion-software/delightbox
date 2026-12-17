import Stripe from 'stripe';
import type { SellerAccountState } from './data/selling.ts';
import { asOneLine, type Shipping } from '../orders.ts';

// Photographers' own Stripe accounts (step 26), behind one interface so tests use a fake
// (seller-fake.ts). Stripe Accounts v2, checked against stripe-node 23.3: a full Stripe
// Dashboard, the photographer pays Stripe's fees (`fees_collector: 'stripe'`) and Stripe carries
// refunds and disputes (`losses_collector: 'stripe'`). We take no commission.

export type SellerAccountReading = SellerAccountState & { closed: boolean };

/** An account event, verified. Thin events: we read the account itself, never the event body. */
export type AccountEvent = { eventId: string; type: string; accountId: string | null };

/** A Checkout page for one order, on the photographer's own account (step 28). */
export type OrderCheckout = {
	accountId: string;
	orderId: string;
	description: string;
	buyerEmail: string;
	lines: { name: string; unitPence: number; quantity: number }[];
	/**
	 * Prints (step 33): Stripe's page asks for a UK address and adds this postage once. Null
	 * for downloads only (no address).
	 */
	postagePence: number | null;
	successUrl: string;
	cancelUrl: string;
	expiresAt: Date;
};

/** What Stripe says about an order's Checkout page. */
export type CheckoutState = {
	sessionId: string;
	orderId: string | null;
	paid: boolean;
	expired: boolean;
	paymentIntentId: string | null;
	/** The address the buyer gave on Stripe's page, when it asked for one (prints). */
	shipping: Shipping | null;
};

/** A charge refunded, fully or partly, by us or in the photographer's Stripe Dashboard. */
export type ChargeRefunded = {
	paymentIntentId: string;
	amountPence: number;
	refundedPence: number;
	/** True once the whole charge is refunded. */
	full: boolean;
};

/** A refund the bank sent back (rare; can be weeks after it was made). */
export type RefundFailed = { refundId: string; paymentIntentId: string | null };

/** A payment event from a photographer's account, verified (steps 28 and 29). */
export type PaymentEvent = {
	eventId: string;
	type: string;
	accountId: string | null;
	checkout: CheckoutState | null;
	chargeRefunded?: ChargeRefunded | null;
	refundFailed?: RefundFailed | null;
};

/** Stripe's answer to a refund request: pending and succeeded both count as made. */
export type RefundResult = { refundId: string; status: string };

export interface SellerGateway {
	/** Makes a Stripe account for the photographer. The same key returns the same account. */
	createAccount(input: {
		photographerId: string;
		email: string;
		businessName: string;
		idempotencyKey: string;
	}): Promise<string>;
	/** Stripe's sign-up pages for the account. Single use; never emailed. */
	onboardingLink(
		accountId: string,
		urls: { refreshUrl: string; returnUrl: string }
	): Promise<string>;
	/** What Stripe says now about card payments and outstanding details. */
	readAccount(accountId: string): Promise<SellerAccountReading>;
	/** Checks the Stripe-Signature header; throws if it does not match. */
	parseAccountEvent(rawBody: string, signature: string): AccountEvent;
	/** Stripe's payment page for an order, charged on the photographer's account. */
	createCheckout(input: OrderCheckout): Promise<{ sessionId: string; url: string }>;
	readCheckout(accountId: string, sessionId: string): Promise<CheckoutState>;
	/** Checks a payment event's signature (the connected-accounts destination); throws if bad. */
	parsePaymentEvent(rawBody: string, signature: string): PaymentEvent;
	/** Refunds an order's payment in full, on the photographer's account. */
	refund(input: {
		accountId: string;
		paymentIntentId: string;
		orderId: string;
		/** Same key, same refund: per order and per paid spell (a bounced refund reopens it). */
		idempotencyKey: string;
	}): Promise<RefundResult>;
}

const idOf = (v: string | { id: string } | null) => (typeof v === 'string' ? v : (v?.id ?? null));

function chargeRefunded(c: Stripe.Charge): ChargeRefunded | null {
	const paymentIntentId = idOf(c.payment_intent);
	if (!paymentIntentId) return null;
	return {
		paymentIntentId,
		amountPence: c.amount,
		refundedPence: c.amount_refunded,
		full: c.refunded
	};
}

/**
 * The address collected on Stripe's page. Since API version 2025-03-31 it is under
 * collected_information (no top-level shipping_details); checked against stripe-node 23.3.
 */
export function shippingOfSession(s: Stripe.Checkout.Session): Shipping | null {
	const d = s.collected_information?.shipping_details;
	const a = d?.address;
	if (!d?.name || !a?.line1 || !a.city || !a.postal_code) return null;
	// Stored as given, one line each (they go on order sheets and parcels).
	return {
		name: asOneLine(d.name),
		line1: asOneLine(a.line1),
		line2: a.line2 ? asOneLine(a.line2) || null : null,
		city: asOneLine(a.city),
		county: a.state ? asOneLine(a.state) || null : null,
		postcode: asOneLine(a.postal_code),
		country: a.country ?? 'GB'
	};
}

export function checkoutState(s: Stripe.Checkout.Session): CheckoutState {
	const intent = s.payment_intent;
	return {
		sessionId: s.id,
		orderId: s.metadata?.orderId ?? s.client_reference_id ?? null,
		paid: s.status === 'complete' && s.payment_status === 'paid',
		expired: s.status === 'expired',
		paymentIntentId: typeof intent === 'string' ? intent : (intent?.id ?? null),
		shipping: shippingOfSession(s)
	};
}

/** Account events the endpoint should send (Stripe Dashboard → event destination). */
export const ACCOUNT_EVENTS = [
	'v2.core.account.updated',
	'v2.core.account.closed',
	'v2.core.account[configuration.merchant].capability_status_updated',
	'v2.core.account[requirements].updated'
];

/** Our summary of a v2 account: whether cards work, and whether Stripe needs details now. */
export function readingOf(account: Stripe.V2.Core.Account): SellerAccountReading {
	const card = account.configuration?.merchant?.capabilities?.card_payments?.status;
	const deadline = account.requirements?.summary?.minimum_deadline?.status;
	const detailsDue = deadline === 'currently_due' || deadline === 'past_due';
	const status =
		card === 'active'
			? 'active'
			: card === 'restricted' || card === 'rejected' || card === 'unsupported'
				? 'restricted'
				: detailsDue || !card
					? 'details_needed'
					: 'pending';
	return { status, detailsDue, closed: account.closed === true };
}

const INCLUDE: Stripe.V2.Core.AccountRetrieveParams.Include[] = [
	'configuration.merchant',
	'requirements'
];

export function createSellerGateway(
	secretKey: string,
	eventsSecret: string,
	paymentsSecret: string
): SellerGateway {
	const stripe = new Stripe(secretKey, { maxNetworkRetries: 2 });

	return {
		async createAccount({ photographerId, email, businessName, idempotencyKey }) {
			const account = await stripe.v2.core.accounts.create(
				{
					contact_email: email,
					display_name: businessName,
					dashboard: 'full',
					identity: { country: 'gb' },
					defaults: {
						currency: 'gbp',
						responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' }
					},
					configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
					metadata: { photographerId }
				},
				{ idempotencyKey }
			);
			return account.id;
		},

		async onboardingLink(accountId, { refreshUrl, returnUrl }) {
			const link = await stripe.v2.core.accountLinks.create({
				account: accountId,
				use_case: {
					type: 'account_onboarding',
					account_onboarding: {
						refresh_url: refreshUrl,
						return_url: returnUrl,
						// Everything Stripe will need, up front, so selling is not interrupted later.
						collection_options: { fields: 'eventually_due' }
					}
				}
			});
			return link.url;
		},

		async readAccount(accountId) {
			return readingOf(await stripe.v2.core.accounts.retrieve(accountId, { include: INCLUDE }));
		},

		async createCheckout(input) {
			const session = await stripe.checkout.sessions.create(
				{
					mode: 'payment',
					currency: 'gbp',
					// Cards, including Apple Pay and Google Pay: payment is known at once.
					allowed_payment_method_types: ['card'],
					customer_email: input.buyerEmail,
					client_reference_id: input.orderId,
					metadata: { orderId: input.orderId },
					payment_intent_data: {
						description: input.description,
						metadata: { orderId: input.orderId }
					},
					line_items: input.lines.map((l) => ({
						quantity: l.quantity,
						price_data: {
							currency: 'gbp',
							unit_amount: l.unitPence,
							product_data: { name: l.name }
						}
					})),
					// Prints: a UK address and one fixed postage price for the whole order.
					...(input.postagePence === null
						? {}
						: {
								shipping_address_collection: { allowed_countries: ['GB'] },
								shipping_options: [
									{
										shipping_rate_data: {
											type: 'fixed_amount',
											fixed_amount: { amount: input.postagePence, currency: 'gbp' },
											display_name: input.postagePence ? 'UK postage' : 'Free UK postage'
										}
									}
								]
							}),
					expires_at: Math.floor(input.expiresAt.getTime() / 1000),
					success_url: input.successUrl,
					cancel_url: input.cancelUrl
				},
				// Direct charge on the photographer's account; no application fee.
				{ stripeContext: input.accountId, idempotencyKey: `order-checkout-${input.orderId}` }
			);
			if (!session.url) throw new Error('Stripe returned no Checkout address');
			return { sessionId: session.id, url: session.url };
		},

		async readCheckout(accountId, sessionId) {
			return checkoutState(
				await stripe.checkout.sessions.retrieve(sessionId, {}, { stripeContext: accountId })
			);
		},

		parsePaymentEvent(rawBody, signature) {
			const event = stripe.webhooks.constructEvent(rawBody, signature, paymentsSecret);
			const object = event.data.object as { object?: string };
			return {
				eventId: event.id,
				type: event.type,
				accountId: event.account ?? null,
				checkout:
					object.object === 'checkout.session'
						? checkoutState(object as Stripe.Checkout.Session)
						: null,
				chargeRefunded:
					event.type === 'charge.refunded' && object.object === 'charge'
						? chargeRefunded(object as Stripe.Charge)
						: null,
				refundFailed:
					event.type === 'refund.failed' && object.object === 'refund'
						? {
								refundId: (object as Stripe.Refund).id,
								paymentIntentId: idOf((object as Stripe.Refund).payment_intent)
							}
						: null
			};
		},

		async refund({ accountId, paymentIntentId, orderId, idempotencyKey }) {
			// The whole amount (no amount given); we take no application fee to return.
			const refund = await stripe.refunds.create(
				{ payment_intent: paymentIntentId, metadata: { orderId } },
				{ stripeContext: accountId, idempotencyKey }
			);
			if (refund.status === 'failed' || refund.status === 'canceled')
				throw new Error(`Stripe refund ${refund.id} ${refund.status}`);
			return { refundId: refund.id, status: refund.status ?? 'pending' };
		},

		parseAccountEvent(rawBody, signature) {
			const event = stripe.parseEventNotification(rawBody, signature, eventsSecret);
			// Account events name the account as their related object.
			const related: unknown = 'related_object' in event ? event.related_object : null;
			const { id, type } = (related ?? {}) as { id?: unknown; type?: unknown };
			const accountId = type === 'v2.core.account' && typeof id === 'string' ? id : null;
			return { eventId: event.id, type: event.type, accountId };
		}
	};
}

/* eslint-disable @typescript-eslint/require-await -- the fake keeps the gateway's async signatures */
import type Stripe from 'stripe';
import type { Card } from './data/billing.ts';
import type { InvoiceToSend, RemoteInvoice, StripeGateway } from './stripe-gateway.ts';

// An in-memory Stripe for tests (step 22). It keeps what was asked of it, and can be told to
// decline a card or to fail part-way through sending an invoice.

type FakeInvoice = RemoteInvoice & {
	customerId: string;
	amountPence: number;
	byEmail: boolean;
	invoiceId: string;
};

export function createFakeStripe() {
	let n = 0;
	// Unique across fakes: the test database keeps earlier tests' Stripe IDs.
	const run = Math.random().toString(36).slice(2, 10);
	const next = (prefix: string) => `${prefix}_${run}${++n}`;
	const customers = new Map<
		string,
		{ photographerId: string; email: string; defaultCard: string | null }
	>();
	const sessions = new Map<string, { customerId: string; card: Card | null }>();
	const invoices = new Map<string, FakeInvoice>();
	const detached: string[] = [];
	const retried: string[] = [];
	const settings = {
		/** These photographers' next card charge is declined. */
		decline: new Set<string>(),
		/** These photographers' next send fails after Stripe made the invoice. */
		failAfterCreate: new Set<string>()
	};

	const gateway: StripeGateway = {
		async createCustomer({ photographerId, email }) {
			const id = next('cus');
			customers.set(id, { photographerId, email, defaultCard: null });
			return id;
		},
		async createSetupSession({ customerId }) {
			const id = next('cs');
			sessions.set(id, { customerId, card: null });
			return `https://checkout.stripe.test/${id}`;
		},
		async setupSessionCard(sessionId) {
			const s = sessions.get(sessionId);
			return { customerId: s?.customerId ?? null, card: s?.card ?? null };
		},
		async makeDefaultCard(customerId, paymentMethodId) {
			customers.get(customerId)!.defaultCard = paymentMethodId;
		},
		async detachCard(paymentMethodId) {
			detached.push(paymentMethodId);
		},
		async sendInvoice(input: InvoiceToSend, onCreated) {
			const id = input.stripeInvoiceId ?? next('in');
			if (!invoices.has(id))
				invoices.set(id, {
					id,
					status: 'draft',
					number: null,
					hostedUrl: null,
					pdfUrl: null,
					customerId: input.customerId,
					amountPence: input.amountPence,
					byEmail: input.byEmail,
					invoiceId: input.invoiceId
				});
			await onCreated(id);
			if (settings.failAfterCreate.delete(input.photographerId)) {
				throw new Error('Stripe is down');
			}
			const inv = invoices.get(id)!;
			inv.number = `DB-${id}`;
			inv.hostedUrl = `https://invoice.stripe.test/${id}`;
			inv.pdfUrl = `https://invoice.stripe.test/${id}.pdf`;
			if (input.byEmail) inv.status = 'open';
			else if (settings.decline.delete(input.photographerId)) {
				inv.status = 'open';
			} else inv.status = 'paid';
			return { ...inv };
		},
		async retryInvoice(stripeInvoiceId) {
			retried.push(stripeInvoiceId);
		},
		verifyEvent() {
			throw new Error('Use the real gateway to test signatures');
		}
	};

	return {
		gateway,
		customers,
		invoices,
		detached,
		retried,
		settings,
		/** Checkout finished with this card. */
		completeSession(sessionUrl: string, last4 = '4242') {
			const id = sessionUrl.split('/').pop()!;
			const card: Card = {
				paymentMethodId: next('pm'),
				brand: 'visa',
				last4,
				expMonth: 8,
				expYear: 2029
			};
			sessions.get(id)!.card = card;
			return { sessionId: id, card };
		},
		/** A Stripe event as the webhook would receive it (after its signature was checked). */
		event(type: string, object: object, created = Math.floor(Date.now() / 1000)) {
			return {
				id: next('evt'),
				type,
				created,
				data: { object }
			} as unknown as Stripe.Event;
		}
	};
}

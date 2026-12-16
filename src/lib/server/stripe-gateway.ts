import Stripe from 'stripe';
import type { Card } from './data/billing.ts';

// Every call the app makes to Stripe (step 22), behind one interface so tests can use a fake
// (stripe-fake.ts). Checked against stripe-node 23.3 and API version 2026-11-18.endive.
// Card details never reach our server: Checkout collects them, and we keep only what the
// Billing page shows.

export type RemoteInvoice = {
	id: string;
	status: string | null;
	number: string | null;
	hostedUrl: string | null;
	pdfUrl: string | null;
};

export type InvoiceToSend = {
	/** Our invoice ID: the idempotency keys and Stripe metadata use it. */
	invoiceId: string;
	photographerId: string;
	customerId: string;
	month: string;
	description: string;
	amountPence: number;
	/** No saved card: Stripe emails the invoice with a link to pay. */
	byEmail: boolean;
	/** Set when an earlier attempt already made the Stripe invoice. */
	stripeInvoiceId: string | null;
};

export interface StripeGateway {
	createCustomer(input: { photographerId: string; email: string; name: string }): Promise<string>;
	/** A Checkout page that saves a card for later charges. Returns its address. */
	createSetupSession(input: {
		customerId: string;
		photographerId: string;
		successUrl: string;
		cancelUrl: string;
	}): Promise<string>;
	/** The customer and saved card of a finished setup session (null if not finished). */
	setupSessionCard(sessionId: string): Promise<{ customerId: string | null; card: Card | null }>;
	makeDefaultCard(customerId: string, paymentMethodId: string): Promise<void>;
	detachCard(paymentMethodId: string): Promise<void>;
	/** Makes, finalises and charges (or emails) one invoice. Safe to call again after a failure. */
	sendInvoice(
		input: InvoiceToSend,
		onCreated: (stripeInvoiceId: string) => Promise<void>
	): Promise<RemoteInvoice>;
	/** Tries an unpaid invoice again, with the customer's current default card. */
	retryInvoice(stripeInvoiceId: string): Promise<void>;
	/** Checks the Stripe-Signature header against the raw body; throws if it does not match. */
	verifyEvent(rawBody: string, signature: string): Stripe.Event;
}

/** How long an emailed invoice gives the photographer to pay. */
export const EMAIL_INVOICE_DAYS = 14;
export const INVOICE_FOOTER = 'VAT not charged.';

const remote = (i: Stripe.Invoice): RemoteInvoice => ({
	id: i.id,
	status: i.status,
	number: i.number,
	hostedUrl: i.hosted_invoice_url ?? null,
	pdfUrl: i.invoice_pdf ?? null
});

const cardOf = (pm: Stripe.PaymentMethod): Card | null =>
	pm.card
		? {
				paymentMethodId: pm.id,
				brand: pm.card.brand,
				last4: pm.card.last4,
				expMonth: pm.card.exp_month,
				expYear: pm.card.exp_year
			}
		: null;

const idOf = (v: string | { id?: string } | null) => (typeof v === 'string' ? v : (v?.id ?? null));

export function createStripeGateway(secretKey: string, webhookSecret: string): StripeGateway {
	const stripe = new Stripe(secretKey, { maxNetworkRetries: 2 });

	return {
		async createCustomer({ photographerId, email, name }) {
			const customer = await stripe.customers.create(
				{ email, name, metadata: { photographerId } },
				{ idempotencyKey: `customer-${photographerId}` }
			);
			return customer.id;
		},

		async createSetupSession({ customerId, photographerId, successUrl, cancelUrl }) {
			const session = await stripe.checkout.sessions.create({
				mode: 'setup',
				currency: 'gbp',
				customer: customerId,
				client_reference_id: photographerId,
				metadata: { photographerId },
				setup_intent_data: { metadata: { photographerId } },
				success_url: successUrl,
				cancel_url: cancelUrl
			});
			if (!session.url) throw new Error('Stripe returned no Checkout address');
			return session.url;
		},

		async setupSessionCard(sessionId) {
			const session = await stripe.checkout.sessions.retrieve(sessionId, {
				expand: ['setup_intent.payment_method']
			});
			const customerId = idOf(session.customer);
			const intent = session.setup_intent;
			if (session.mode !== 'setup' || session.status !== 'complete' || !intent)
				return { customerId, card: null };
			const setup =
				typeof intent === 'string'
					? await stripe.setupIntents.retrieve(intent, { expand: ['payment_method'] })
					: intent;
			if (setup.status !== 'succeeded' || !setup.payment_method) return { customerId, card: null };
			const pm =
				typeof setup.payment_method === 'string'
					? await stripe.paymentMethods.retrieve(setup.payment_method)
					: setup.payment_method;
			return { customerId, card: cardOf(pm) };
		},

		async makeDefaultCard(customerId, paymentMethodId) {
			await stripe.customers.update(customerId, {
				invoice_settings: { default_payment_method: paymentMethodId }
			});
		},

		async detachCard(paymentMethodId) {
			try {
				await stripe.paymentMethods.detach(paymentMethodId);
			} catch (e) {
				// Already detached: nothing to do.
				if (!(e instanceof Stripe.errors.StripeInvalidRequestError)) throw e;
			}
		},

		async sendInvoice(input, onCreated) {
			const key = (step: string) => `invoice-${input.invoiceId}-${step}`;
			let invoice = input.stripeInvoiceId
				? await stripe.invoices.retrieve(input.stripeInvoiceId)
				: await stripe.invoices.create(
						{
							customer: input.customerId,
							currency: 'gbp',
							auto_advance: false,
							pending_invoice_items_behavior: 'exclude',
							...(input.byEmail
								? { collection_method: 'send_invoice', days_until_due: EMAIL_INVOICE_DAYS }
								: { collection_method: 'charge_automatically' }),
							description: input.description,
							footer: INVOICE_FOOTER,
							metadata: {
								invoiceId: input.invoiceId,
								photographerId: input.photographerId,
								month: input.month
							}
						},
						{ idempotencyKey: key('create') }
					);
			await onCreated(invoice.id);

			if (invoice.status === 'draft') {
				// The line is added once: a draft with an amount already has it.
				if (invoice.amount_due === 0)
					await stripe.invoiceItems.create(
						{
							customer: input.customerId,
							invoice: invoice.id,
							currency: 'gbp',
							amount: input.amountPence,
							description: input.description
						},
						{ idempotencyKey: key('item') }
					);
				// Card: Stripe retries failed payments itself (auto_advance). Email: sent below.
				invoice = await stripe.invoices.finalizeInvoice(
					invoice.id,
					{ auto_advance: !input.byEmail },
					{ idempotencyKey: key('finalize') }
				);
			}

			if (invoice.status === 'open') {
				if (input.byEmail) {
					invoice = await stripe.invoices.sendInvoice(
						invoice.id,
						{},
						{ idempotencyKey: key('send') }
					);
				} else {
					try {
						invoice = await stripe.invoices.pay(invoice.id, {}, { idempotencyKey: key('pay') });
					} catch (e) {
						// A declined card or one needing the photographer's confirmation: the invoice is
						// sent, and the webhook records what happened.
						if (!(e instanceof Stripe.errors.StripeCardError)) throw e;
						invoice = await stripe.invoices.retrieve(invoice.id);
					}
				}
			}
			return remote(invoice);
		},

		async retryInvoice(stripeInvoiceId) {
			try {
				await stripe.invoices.pay(stripeInvoiceId);
			} catch (e) {
				if (!(e instanceof Stripe.errors.StripeCardError)) throw e;
			}
		},

		verifyEvent(rawBody, signature) {
			return stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
		}
	};
}

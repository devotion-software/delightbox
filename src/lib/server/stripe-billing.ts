import type Stripe from 'stripe';
import { formatBytes } from '../format.ts';
import { expiresAtFor, ukToday } from '../expiry.ts';
import { closingBills, monthBill, monthDays, previousMonth } from './billing.ts';
import type { createDataLayer } from './data/layer.ts';
import { ConflictError } from './data/errors.ts';
import { UNPAID_STATUSES, type InvoiceStatus } from './data/billing.ts';
import type { StripeGateway } from './stripe-gateway.ts';

// Stripe billing (step 22): saving a card, the monthly invoices and Stripe's webhooks. Kept
// free of environment settings so tests run it with a fake gateway; stripe.ts wires it up.

type Data = Pick<ReturnType<typeof createDataLayer>, 'forPhotographer' | 'stripeRecords'>;

/** Thrown when card payments are not switched on (BILLING_ENABLED). */
export class BillingOffError extends ConflictError {
	constructor() {
		super('billing_off', 'Card payments are not switched on yet.');
	}
}

/** Invoices sent to Stripe per run. */
const SEND_BATCH = 50;

/** "December 2026". */
export const monthName = (month: string) => {
	const [y, m] = month.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-GB', {
		month: 'long',
		year: 'numeric',
		timeZone: 'UTC'
	});
};

export const invoiceDescription = (month: string, averageBytes: number) =>
	`Storage, ${monthName(month)}: average ${formatBytes(averageBytes)}`;

const INVOICE_EVENTS: Record<string, InvoiceStatus | null> = {
	'invoice.finalized': 'open',
	'invoice.paid': 'paid',
	'invoice.payment_failed': 'failed',
	'invoice.payment_action_required': 'action_required',
	'invoice.voided': 'void',
	'invoice.marked_uncollectible': 'uncollectible'
};

/** Event types the webhook acts on; the endpoint in Stripe needs only these. */
export const HANDLED_EVENTS = ['checkout.session.completed', ...Object.keys(INVOICE_EVENTS)];

export function createStripeBilling(deps: {
	data: Data;
	/** Null when card payments are off. */
	gateway: StripeGateway | null;
	origin: string;
	now?: () => Date;
}) {
	const { data } = deps;
	const records = data.stripeRecords;
	const now = deps.now ?? (() => new Date());

	function gateway() {
		if (!deps.gateway) throw new BillingOffError();
		return deps.gateway;
	}

	async function customerFor(photographerId: string) {
		const mine = data.forPhotographer(photographerId).billing;
		const existing = await mine.customer();
		if (existing) return existing;
		const contact = await records.contactOf(photographerId);
		const customerId = await gateway().createCustomer({ photographerId, ...contact });
		return mine.saveCustomer(customerId);
	}

	/** Saves a finished setup session's card as the photographer's card for invoices. */
	async function saveCardFrom(photographerId: string, sessionId: string) {
		const mine = data.forPhotographer(photographerId).billing;
		const customer = await mine.customer();
		const { customerId, card } = await gateway().setupSessionCard(sessionId);
		// A session for someone else's customer is ignored.
		if (!customer || !card || customerId !== customer.stripeCustomerId) return false;
		if (customer.paymentMethodId === card.paymentMethodId) return true;
		await gateway().makeDefaultCard(customer.stripeCustomerId, card.paymentMethodId);
		await mine.saveCard(card);
		if (customer.paymentMethodId) await gateway().detachCard(customer.paymentMethodId);
		// Bills the old card could not pay are tried again with the new one.
		for (const id of await records.unpaidOnCard(photographerId)) await gateway().retryInvoice(id);
		return true;
	}

	return {
		enabled: deps.gateway !== null,

		/** Starts Stripe Checkout to add or replace the card. Returns the address to open. */
		async startCardSetup(photographerId: string) {
			const customer = await customerFor(photographerId);
			return gateway().createSetupSession({
				customerId: customer.stripeCustomerId,
				photographerId,
				successUrl: `${deps.origin}/account/billing?card_session={CHECKOUT_SESSION_ID}`,
				cancelUrl: `${deps.origin}/account/billing`
			});
		},

		/**
		 * Back from Checkout: saves the card at once rather than waiting for the webhook. The
		 * session must belong to the signed-in photographer's own Stripe customer.
		 */
		finishCardSetup: (photographerId: string, sessionId: string) =>
			saveCardFrom(photographerId, sessionId),

		async removeCard(photographerId: string) {
			const mine = data.forPhotographer(photographerId).billing;
			const customer = await mine.customer();
			if (!customer?.paymentMethodId) return;
			await gateway().detachCard(customer.paymentMethodId);
			await mine.saveCard(null);
		},

		/**
		 * The monthly run: records last month's bill for everyone (once), then sends the unsent
		 * ones to Stripe. Runs hourly; last month closes once its final day has been sampled,
		 * which is from the 2nd onwards (UK).
		 */
		async billLastMonth() {
			const today = ukToday(now());
			if (Number(today.slice(8)) < 2) return { recorded: 0, sent: 0, failed: 0 };
			const month = previousMonth(today.slice(0, 7));
			const end = expiresAtFor(monthDays(month).last);
			let recorded = 0;
			for (const photographerId of await records.toBill(month, end)) {
				const bill = await monthBill(data.forPhotographer(photographerId), month);
				await records.recordBill({
					photographerId,
					month,
					averageBytes: bill.averageBytes,
					amountPence: bill.pence
				});
				recorded += 1;
			}
			return { recorded, ...(await this.sendPending()) };
		},

		/**
		 * Account deletion (step 25): records and sends the bills still owed (last month if
		 * unbilled, this month so far), then reports which of the account's bills are not paid.
		 * Emailed bills still open are not counted: Stripe keeps them and the email has the link.
		 * Card payments off: nothing is charged, so nothing is owed.
		 */
		async closingBills(photographerId: string) {
			if (!deps.gateway) return { billedPence: 0, unpaid: [] as string[] };
			const mine = data.forPhotographer(photographerId);
			let billedPence = 0;
			for (const bill of await closingBills(mine, now())) {
				await records.recordBill({
					photographerId,
					month: bill.month,
					averageBytes: bill.averageBytes,
					amountPence: bill.pence
				});
				billedPence += bill.pence;
			}
			await this.sendPending(photographerId);
			const unpaid = (await mine.billing.invoices()).filter(
				(i) =>
					i.status === 'pending' ||
					(UNPAID_STATUSES as readonly string[]).includes(i.status) ||
					(i.status === 'open' && i.collection === 'card')
			);
			return { billedPence, unpaid: unpaid.map((i) => i.month) };
		},

		/**
		 * Sends recorded bills to Stripe (all, or one photographer's). A failure is kept and
		 * retried next run.
		 */
		async sendPending(photographerId?: string) {
			if (!deps.gateway) return { sent: 0, failed: 0 };
			let sent = 0;
			let failed = 0;
			for (const bill of await records.pending(SEND_BATCH, photographerId)) {
				try {
					const customerId =
						bill.stripeCustomerId ?? (await customerFor(bill.photographerId)).stripeCustomerId;
					const byEmail = !bill.paymentMethodId;
					const result = await deps.gateway.sendInvoice(
						{
							invoiceId: bill.id,
							photographerId: bill.photographerId,
							customerId,
							month: bill.month,
							description: invoiceDescription(bill.month, bill.averageBytes),
							amountPence: bill.amountPence,
							byEmail,
							stripeInvoiceId: bill.stripeInvoiceId
						},
						(stripeInvoiceId) => records.setStripeInvoice(bill.id, stripeInvoiceId)
					);
					await records.markSent(bill.id, {
						collection: byEmail ? 'email' : 'card',
						paid: result.status === 'paid',
						number: result.number,
						hostedUrl: result.hostedUrl,
						pdfUrl: result.pdfUrl
					});
					sent += 1;
				} catch (e) {
					await records.markSendFailed(bill.id, e instanceof Error ? e.message : String(e));
					failed += 1;
				}
			}
			return { sent, failed };
		},

		/**
		 * Applies one verified Stripe event. Each handler can safely run twice: the webhook
		 * route skips events already recorded, and a retry after a failure runs it again.
		 */
		async handleEvent(event: Stripe.Event) {
			if (event.type === 'checkout.session.completed') {
				const session = event.data.object;
				if (session.mode !== 'setup' || !session.customer) return 'ignored';
				const customerId =
					typeof session.customer === 'string' ? session.customer : session.customer.id;
				const photographerId = await records.photographerForCustomer(customerId);
				if (!photographerId) return 'ignored';
				return (await saveCardFrom(photographerId, session.id)) ? 'card saved' : 'ignored';
			}
			if (event.type in INVOICE_EVENTS) {
				const inv = event.data.object as Stripe.Invoice;
				if (!inv.id) return 'ignored';
				const took = await records.applyInvoiceEvent(inv.id, {
					status: INVOICE_EVENTS[event.type],
					number: inv.number,
					hostedUrl: inv.hosted_invoice_url ?? null,
					pdfUrl: inv.invoice_pdf ?? null,
					at: new Date(event.created * 1000)
				});
				return took ? 'updated' : 'ignored';
			}
			return 'ignored';
		}
	};
}

export type StripeBilling = ReturnType<typeof createStripeBilling>;

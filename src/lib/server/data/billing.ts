import {
	and,
	asc,
	count,
	desc,
	eq,
	inArray,
	isNull,
	lt,
	lte,
	notExists,
	or,
	sql
} from 'drizzle-orm';
import { MIN_CAP_PENCE, uploadBlock } from '../../billing.ts';
import type { Context, Executor } from './context.ts';
import { InvalidInputError, NotFoundError } from './errors.ts';
import {
	billingCustomer,
	invoice,
	photo,
	photographer,
	printUpload,
	stripeEvent,
	user
} from './schema.ts';
import { storedBytesSum } from './stored-bytes.ts';

// Stripe billing records (step 22): a photographer's Stripe customer and card, and their
// monthly invoices. Amounts are pence (CLAUDE.md rule 7).

export type InvoiceStatus = (typeof invoice.$inferSelect)['status'];

/** Statuses that need the photographer to act: the banner and (step 23) the upload block. */
export const UNPAID_STATUSES = ['failed', 'action_required'] as const satisfies InvoiceStatus[];

export type Card = {
	paymentMethodId: string;
	brand: string;
	last4: string;
	expMonth: number;
	expYear: number;
};

/** Largest limit accepted: £100,000 a month. */
export const MAX_CAP_PENCE = 10_000_000;

/**
 * Holds the photographer's row until the transaction ends, so uploads started at the same
 * moment are checked one after another (step 23). Must be the transaction's first read: in
 * MariaDB's repeatable read the first plain read fixes the snapshot, and a snapshot taken
 * before the lock would miss uploads committed while waiting for it.
 */
export async function lockPhotographer(tx: Executor, photographerId: string) {
	const [row] = await tx
		.select({ id: photographer.id })
		.from(photographer)
		.where(eq(photographer.id, photographerId))
		.for('update');
	if (!row) throw new NotFoundError('Photographer');
}

/**
 * Whether this photographer may start storing `addingBytes` more (step 23). Counts finished
 * originals, print JPEGs and uploads in progress.
 */
export async function uploadBlockFor(
	db: Executor,
	photographerId: string,
	addingBytes: number,
	options: { cardRequired: boolean }
) {
	const [me] = await db
		.select({ cap: photographer.spendCapPence, suspendedAt: photographer.suspendedAt })
		.from(photographer)
		.where(eq(photographer.id, photographerId));
	if (!me) throw new NotFoundError('Photographer');
	const [[stored], [printing], [customer], [unpaid]] = await Promise.all([
		db
			.select({ bytes: storedBytesSum() })
			.from(photo)
			.where(eq(photo.photographerId, photographerId)),
		// Print JPEGs on their way up (18 Dec 2026).
		db
			.select({ bytes: sql<number>`coalesce(sum(${printUpload.bytes}), 0)`.mapWith(Number) })
			.from(printUpload)
			.where(eq(printUpload.photographerId, photographerId)),
		db
			.select({ card: billingCustomer.paymentMethodId })
			.from(billingCustomer)
			.where(eq(billingCustomer.photographerId, photographerId)),
		db
			.select({ n: count() })
			.from(invoice)
			.where(
				and(eq(invoice.photographerId, photographerId), inArray(invoice.status, UNPAID_STATUSES))
			)
	]);
	return uploadBlock({
		storedBytes: stored.bytes + printing.bytes,
		addingBytes,
		capPence: me.cap,
		cardRequired: options.cardRequired,
		hasCard: Boolean(customer?.card),
		unpaidBills: unpaid.n,
		suspended: me.suspendedAt !== null
	});
}

/** Read and changed by one photographer (forPhotographer(id).billing). */
export function billingFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;

	return {
		async customer() {
			const [row] = await db
				.select()
				.from(billingCustomer)
				.where(eq(billingCustomer.photographerId, photographerId));
			return row ?? null;
		},

		/**
		 * Records the Stripe customer made for this photographer. If two requests raced, the
		 * first one recorded wins and is returned.
		 */
		async saveCustomer(stripeCustomerId: string) {
			await db.insert(billingCustomer).ignore().values({ photographerId, stripeCustomerId });
			const [row] = await db
				.select()
				.from(billingCustomer)
				.where(eq(billingCustomer.photographerId, photographerId));
			// The insert was ignored because another photographer has this Stripe customer.
			if (!row) throw new Error('That Stripe customer belongs to another account');
			return row;
		},

		/** The saved card's details (or none), shown on the Billing page. */
		async saveCard(card: Card | null) {
			await db
				.update(billingCustomer)
				.set({
					paymentMethodId: card?.paymentMethodId ?? null,
					cardBrand: card?.brand ?? null,
					cardLast4: card?.last4 ?? null,
					cardExpMonth: card?.expMonth ?? null,
					cardExpYear: card?.expYear ?? null
				})
				.where(eq(billingCustomer.photographerId, photographerId));
		},

		/** What would stop `addingBytes` more from being uploaded now, if anything. */
		uploadBlock: (addingBytes: number, options: { cardRequired: boolean }) =>
			uploadBlockFor(db, photographerId, addingBytes, options),

		async spendCap() {
			const [row] = await db
				.select({ cap: photographer.spendCapPence })
				.from(photographer)
				.where(eq(photographer.id, photographerId));
			return row?.cap ?? null;
		},

		/** Sets the monthly limit in pence, or removes it (null). */
		async setSpendCap(pence: number | null) {
			if (
				pence !== null &&
				(!Number.isInteger(pence) || pence < MIN_CAP_PENCE || pence > MAX_CAP_PENCE)
			)
				throw new InvalidInputError('Invalid spending limit', [
					{ path: ['capPence'], message: 'Set a limit of at least £1, in whole pence' }
				]);
			await db
				.update(photographer)
				.set({ spendCapPence: pence })
				.where(eq(photographer.id, photographerId));
		},

		/** Newest first. */
		invoices(limit = 24) {
			return db
				.select()
				.from(invoice)
				.where(eq(invoice.photographerId, photographerId))
				.orderBy(desc(invoice.month))
				.limit(limit);
		},

		/** Bills Stripe could not take: shown as a banner until paid. */
		unpaid() {
			return db
				.select()
				.from(invoice)
				.where(
					and(eq(invoice.photographerId, photographerId), inArray(invoice.status, UNPAID_STATUSES))
				)
				.orderBy(asc(invoice.month));
		}
	};
}

/** Sending to Stripe is retried this many times (hourly), then left for the admin. */
export const MAX_SEND_ATTEMPTS = 5;

/**
 * The monthly run and Stripe's webhooks (step 22). Deliberately unscoped: the run finds work
 * across every photographer, and a webhook names a Stripe object, never a photographer. Every
 * write is keyed by a Stripe ID or our own invoice ID.
 */
export function stripeRecordFunctions(ctx: Context) {
	const { db } = ctx;

	return {
		/** Photographers who existed before `monthEnd` and have no invoice for `month` yet. */
		async toBill(month: string, monthEnd: Date) {
			const rows = await db
				.select({ id: photographer.id })
				.from(photographer)
				.where(
					and(
						lt(photographer.createdAt, monthEnd),
						notExists(
							db
								.select({ one: sql`1` })
								.from(invoice)
								.where(and(eq(invoice.photographerId, photographer.id), eq(invoice.month, month)))
						)
					)
				)
				.orderBy(asc(photographer.id));
			return rows.map((r) => r.id);
		},

		/** Records a month's bill once: a second run for the same month changes nothing. */
		async recordBill(input: {
			photographerId: string;
			month: string;
			averageBytes: number;
			amountPence: number;
		}) {
			await db
				.insert(invoice)
				.ignore()
				.values({ ...input, status: input.amountPence > 0 ? 'pending' : 'free' });
		},

		/**
		 * Bills waiting to go to Stripe, with what is needed to send them; only one
		 * photographer's when closing their account (step 25).
		 */
		pending(limit: number, photographerId?: string) {
			return db
				.select({
					id: invoice.id,
					photographerId: invoice.photographerId,
					month: invoice.month,
					averageBytes: invoice.averageBytes,
					amountPence: invoice.amountPence,
					stripeInvoiceId: invoice.stripeInvoiceId,
					stripeCustomerId: billingCustomer.stripeCustomerId,
					paymentMethodId: billingCustomer.paymentMethodId,
					email: user.email,
					businessName: photographer.businessName
				})
				.from(invoice)
				.innerJoin(photographer, eq(photographer.id, invoice.photographerId))
				.innerJoin(user, eq(user.id, photographer.userId))
				.leftJoin(billingCustomer, eq(billingCustomer.photographerId, invoice.photographerId))
				.where(
					and(
						eq(invoice.status, 'pending'),
						lt(invoice.sendAttempts, MAX_SEND_ATTEMPTS),
						photographerId ? eq(invoice.photographerId, photographerId) : undefined
					)
				)
				.orderBy(asc(invoice.month), asc(invoice.id))
				.limit(limit);
		},

		/** Kept as soon as Stripe makes the invoice, so a retry carries on with the same one. */
		async setStripeInvoice(invoiceId: string, stripeInvoiceId: string) {
			await db
				.update(invoice)
				.set({ stripeInvoiceId })
				.where(and(eq(invoice.id, invoiceId), isNull(invoice.stripeInvoiceId)));
		},

		async markSent(
			invoiceId: string,
			sent: {
				collection: 'card' | 'email';
				/** Stripe took the payment while sending. */
				paid: boolean;
				number: string | null;
				hostedUrl: string | null;
				pdfUrl: string | null;
			}
		) {
			const { paid, ...fields } = sent;
			// Leaves a status a webhook has already set (paid, failed) alone.
			await db
				.update(invoice)
				.set({
					...fields,
					status: paid
						? sql`if(${invoice.status} = 'void', 'void', 'paid')`
						: sql`if(${invoice.status} = 'pending', 'open', ${invoice.status})`
				})
				.where(eq(invoice.id, invoiceId));
		},

		async markSendFailed(invoiceId: string, error: string) {
			await db
				.update(invoice)
				.set({
					sendAttempts: sql`${invoice.sendAttempts} + 1`,
					lastError: error.slice(0, 500)
				})
				.where(eq(invoice.id, invoiceId));
		},

		/**
		 * Applies a Stripe invoice event. An event older than the last one applied is ignored,
		 * so events arriving out of order cannot undo a payment. Returns whether it took.
		 */
		async applyInvoiceEvent(
			stripeInvoiceId: string,
			change: {
				status: InvoiceStatus | null;
				number: string | null;
				hostedUrl: string | null;
				pdfUrl: string | null;
				at: Date;
			}
		) {
			const { status, at, ...links } = change;
			const [result] = await db
				.update(invoice)
				.set({
					...(status ? { status } : {}),
					...Object.fromEntries(Object.entries(links).filter(([, v]) => v !== null)),
					lastEventAt: at
				})
				.where(
					and(
						eq(invoice.stripeInvoiceId, stripeInvoiceId),
						or(isNull(invoice.lastEventAt), lte(invoice.lastEventAt, at)),
						// Paid and void are final, except by a newer paid/void/uncollectible.
						status && !['paid', 'void', 'uncollectible'].includes(status)
							? sql`${invoice.status} not in ('paid', 'void')`
							: undefined
					)
				);
			return result.affectedRows > 0;
		},

		/** The sign-in email and business name, for a new Stripe customer. */
		async contactOf(photographerId: string) {
			const [row] = await db
				.select({ email: user.email, name: photographer.businessName })
				.from(photographer)
				.innerJoin(user, eq(user.id, photographer.userId))
				.where(eq(photographer.id, photographerId));
			if (!row) throw new Error('No sign-in for this photographer');
			return row;
		},

		/** The photographer a Stripe customer belongs to, if any. */
		async photographerForCustomer(stripeCustomerId: string) {
			const [row] = await db
				.select({ photographerId: billingCustomer.photographerId })
				.from(billingCustomer)
				.where(eq(billingCustomer.stripeCustomerId, stripeCustomerId));
			return row?.photographerId ?? null;
		},

		/** Card invoices Stripe could not take: tried again when a new card is saved. */
		async unpaidOnCard(photographerId: string) {
			const rows = await db
				.select({ stripeInvoiceId: invoice.stripeInvoiceId })
				.from(invoice)
				.where(
					and(
						eq(invoice.photographerId, photographerId),
						inArray(invoice.status, ['open', ...UNPAID_STATUSES])
					)
				);
			return rows.flatMap((r) => (r.stripeInvoiceId ? [r.stripeInvoiceId] : []));
		}
	};
}

export type StripeRecords = ReturnType<typeof stripeRecordFunctions>;

/** Webhook events already applied (step 22). Unscoped: an event names no photographer. */
export function stripeEventFunctions(ctx: Context) {
	const { db } = ctx;
	return {
		async seen(eventId: string) {
			const [row] = await db
				.select({ id: stripeEvent.id })
				.from(stripeEvent)
				.where(eq(stripeEvent.id, eventId));
			return Boolean(row);
		},
		async record(eventId: string, type: string) {
			await db.insert(stripeEvent).ignore().values({ id: eventId, type, receivedAt: ctx.now() });
		},
		/** Stripe stops resending after 3 days, so old records are not needed. */
		async removeBefore(cutoff: Date) {
			await db.delete(stripeEvent).where(lt(stripeEvent.receivedAt, cutoff));
		}
	};
}

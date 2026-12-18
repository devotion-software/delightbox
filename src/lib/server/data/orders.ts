import { and, asc, desc, eq, inArray, isNull, lt, ne, or, sql } from 'drizzle-orm';
import { owned, type Context } from './context.ts';
import { ConflictError, ER_DUP_ENTRY, NotFoundError, dbErrno } from './errors.ts';
import { album, clientOrder, clientOrderItem, clientOrderPrint, photographer } from './schema.ts';
import type { Shipping } from '../../orders.ts';

// Client orders (step 28): digital downloads, and prints (step 33), bought from one album.
// Prices come from the server's quote (src/lib/prices.ts, src/lib/price-list.ts), never from
// the client.

export type OrderStatus = (typeof clientOrder.$inferSelect)['status'];
export type OrderRow = typeof clientOrder.$inferSelect;
export type OrderItemRow = typeof clientOrderItem.$inferSelect;
export type OrderPrintRow = typeof clientOrderPrint.$inferSelect;
export type OrderWithItems = OrderRow & { items: OrderItemRow[]; prints: OrderPrintRow[] };

/** Statuses whose downloads are unlocked. */
export const PAID_STATUSES: OrderStatus[] = ['paid', 'in_progress', 'sent'];
/** Statuses still needing the photographer: shown as "Orders waiting". */
export const WAITING_STATUSES: OrderStatus[] = ['awaiting_payment', 'paid', 'in_progress'];
/**
 * The status a newly paid order takes. Digital downloads have nothing left to do, so they go
 * straight to Sent; an order with prints stops at Paid, for posting (step 33).
 */
export const PAID_DIGITAL: OrderStatus = 'sent';
export const paidStatusOf = (o: Pick<OrderRow, 'printCopies'>): OrderStatus =>
	o.printCopies > 0 ? 'paid' : PAID_DIGITAL;
/** The same, in SQL, for changes made without reading the order first. */
const paidStatusSql = sql<OrderStatus>`if(${clientOrder.printCopies} > 0, 'paid', 'sent')`;

/** Where an order's prints go, if it has an address. */
export function shippingOf(o: OrderRow): Shipping | null {
	if (!o.shipName || !o.shipLine1 || !o.shipCity || !o.shipPostcode) return null;
	return {
		name: o.shipName,
		line1: o.shipLine1,
		line2: o.shipLine2,
		city: o.shipCity,
		county: o.shipCounty,
		postcode: o.shipPostcode,
		country: o.shipCountry ?? 'GB'
	};
}

const shippingColumns = (s: Shipping | null) =>
	s
		? {
				shipName: s.name.slice(0, 200),
				shipLine1: s.line1.slice(0, 200),
				shipLine2: s.line2?.slice(0, 200) || null,
				shipCity: s.city.slice(0, 100),
				shipCounty: s.county?.slice(0, 100) || null,
				shipPostcode: s.postcode.slice(0, 16),
				shipCountry: s.country.slice(0, 2).toUpperCase()
			}
		: {};

export class OrderStatusError extends ConflictError {
	constructor(message: string) {
		super('wrong_status', message);
	}
}
export const FIRST_ORDER_NUMBER = 1001;

async function withItems(ctx: Context, orders: OrderRow[]): Promise<OrderWithItems[]> {
	if (orders.length === 0) return [];
	const ids = orders.map((o) => o.id);
	const [items, prints] = await Promise.all([
		ctx.db
			.select()
			.from(clientOrderItem)
			.where(inArray(clientOrderItem.orderId, ids))
			.orderBy(asc(clientOrderItem.position)),
		ctx.db
			.select()
			.from(clientOrderPrint)
			.where(inArray(clientOrderPrint.orderId, ids))
			.orderBy(asc(clientOrderPrint.position))
	]);
	return orders.map((o) => ({
		...o,
		items: items.filter((i) => i.orderId === o.id),
		prints: prints.filter((p) => p.orderId === o.id)
	}));
}

/** The photographer's orders (forPhotographer(id).orders). Unpaid online checkouts are hidden. */
export function orderFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;
	const visible = and(owned(clientOrder, photographerId), ne(clientOrder.status, 'checkout'));
	return {
		/** Newest first, with what each bought. */
		async list(albumId?: string) {
			const rows = await db
				.select()
				.from(clientOrder)
				.where(albumId ? and(visible, eq(clientOrder.albumId, albumId)) : visible)
				.orderBy(desc(clientOrder.number));
			return withItems(ctx, rows);
		},

		async get(orderId: string) {
			const [row] = await db
				.select()
				.from(clientOrder)
				.where(and(visible, eq(clientOrder.id, orderId)));
			if (!row) throw new NotFoundError('Order');
			return (await withItems(ctx, [row]))[0];
		},

		/** How many orders there are (unpaid online checkouts aside). */
		async count() {
			const [row] = await db
				.select({ n: sql<number>`count(*)` })
				.from(clientOrder)
				.where(visible);
			return Number(row?.n ?? 0);
		},

		/** Orders still needing the photographer (the dashboard's "Orders waiting"). */
		async waitingCount() {
			const [row] = await db
				.select({ n: sql<number>`count(*)` })
				.from(clientOrder)
				.where(and(visible, inArray(clientOrder.status, WAITING_STATUSES)));
			return Number(row?.n ?? 0);
		},

		/**
		 * Moves an order on, only from the statuses given: a double click or a late webhook
		 * cannot apply a change twice. Throws wrong_status otherwise.
		 */
		async changeStatus(
			orderId: string,
			from: OrderStatus[],
			to: OrderStatus,
			extra: Partial<
				Pick<OrderRow, 'paidAt' | 'refundedAt' | 'refundedPence' | 'stripeRefundId' | 'tracking'>
			> = {}
		) {
			const current = await this.get(orderId);
			const [result] = await db
				.update(clientOrder)
				.set({ status: to, statusChangedAt: ctx.now(), ...extra })
				.where(
					and(
						owned(clientOrder, photographerId),
						eq(clientOrder.id, orderId),
						inArray(clientOrder.status, from)
					)
				);
			if (result.affectedRows !== 1)
				throw new OrderStatusError(
					`Order #${current.number} is ${current.status.replace('_', ' ')}, so this cannot be done.`
				);
			return this.get(orderId);
		},

		/** Changes the tracking of a sent order (step 34). No email. */
		async setTracking(orderId: string, tracking: string | null) {
			const current = await this.get(orderId);
			const [result] = await db
				.update(clientOrder)
				.set({ tracking })
				.where(
					and(
						owned(clientOrder, photographerId),
						eq(clientOrder.id, orderId),
						eq(clientOrder.status, 'sent')
					)
				);
			if (result.affectedRows !== 1)
				throw new OrderStatusError(
					`Order #${current.number} is not sent, so it has no tracking to change.`
				);
			return this.get(orderId);
		},

		/** A new private link for the buyer; the old one stops working. */
		async replaceToken(orderId: string, tokenHash: string) {
			await this.get(orderId);
			await db
				.update(clientOrder)
				.set({ tokenHash })
				.where(and(owned(clientOrder, photographerId), eq(clientOrder.id, orderId)));
		}
	};
}

export type NewOrder = {
	photographerId: string;
	albumId: string;
	albumTitle: string;
	tokenHash: string;
	buyerEmail: string;
	buyerName: string;
	payment: 'online' | 'offline';
	stripeAccountId: string | null;
	lines: {
		kind: 'photo' | 'album';
		photoId: string | null;
		filename: string | null;
		pence: number;
	}[];
	/** Prints (step 33), priced by the server; their crops in fractions of the photo. */
	prints?: {
		photoId: string;
		filename: string;
		productName: string;
		size: { label: string; unit: 'in' | 'cm'; widthTenths: number; heightTenths: number };
		unitPence: number;
		quantity: number;
		crop: { x: number; y: number; w: number; h: number };
	}[];
	/** Once per order with prints. */
	postagePence?: number;
	/** Typed at checkout (online payment off); Stripe's page collects it otherwise. */
	shipping?: Shipping | null;
};

/** A fraction from 0 to 1 as whole millionths. */
const millionths = (f: number) => Math.min(1_000_000, Math.max(0, Math.round(f * 1_000_000)));

/**
 * Orders as clients reach them (no account): placed from a gallery the server found, then by
 * the hash of their private link's token, or by Stripe's Checkout session. Unscoped for that
 * reason; each call starts from one of those.
 */
export function clientOrderFunctions(ctx: Context) {
	const { db } = ctx;

	const one = async (where: ReturnType<typeof eq>) => {
		const [row] = await db.select().from(clientOrder).where(where);
		return row ? (await withItems(ctx, [row]))[0] : null;
	};

	return {
		/** Places an order with the next number for this photographer. */
		async create(input: NewOrder) {
			const prints = input.prints ?? [];
			const postagePence = prints.length ? (input.postagePence ?? 0) : 0;
			const totalPence =
				input.lines.reduce((n, l) => n + l.pence, 0) +
				prints.reduce((n, p) => n + p.unitPence * p.quantity, 0) +
				postagePence;
			const printCopies = prints.reduce((n, p) => n + p.quantity, 0);
			// Two orders at once may pick the same number: the unique key refuses one; try again.
			for (let attempt = 0; attempt < 5; attempt++) {
				try {
					return await db.transaction(async (tx) => {
						// Locked as Account → Selling locks it to turn selling off: an order is
						// placed before that, and blocks it, or not at all.
						const [owner] = await tx
							.select({ sellingEnabled: photographer.sellingEnabled })
							.from(photographer)
							.where(eq(photographer.id, input.photographerId))
							.for('update');
						if (!owner?.sellingEnabled)
							throw new ConflictError('cannot_sell', 'Photos cannot be bought right now.');
						const [last] = await tx
							.select({ n: sql<number | null>`max(${clientOrder.number})` })
							.from(clientOrder)
							.where(eq(clientOrder.photographerId, input.photographerId));
						const number = Math.max(FIRST_ORDER_NUMBER, Number(last?.n ?? 0) + 1);
						const [row] = await tx
							.insert(clientOrder)
							.values({
								photographerId: input.photographerId,
								albumId: input.albumId,
								albumTitle: input.albumTitle.slice(0, 200),
								number,
								tokenHash: input.tokenHash,
								buyerEmail: input.buyerEmail,
								buyerName: input.buyerName,
								status: input.payment === 'online' ? 'checkout' : 'awaiting_payment',
								payment: input.payment,
								totalPence,
								stripeAccountId: input.stripeAccountId,
								postagePence,
								printCopies,
								...shippingColumns(input.shipping ?? null)
							})
							.$returningId();
						if (input.lines.length)
							await tx.insert(clientOrderItem).values(
								input.lines.map((l, position) => ({
									orderId: row.id,
									photographerId: input.photographerId,
									kind: l.kind,
									photoId: l.photoId,
									filename: l.filename,
									pricePence: l.pence,
									position
								}))
							);
						if (prints.length)
							await tx.insert(clientOrderPrint).values(
								prints.map((p, position) => ({
									orderId: row.id,
									photographerId: input.photographerId,
									photoId: p.photoId,
									filename: p.filename.slice(0, 255),
									productName: p.productName.slice(0, 80),
									sizeLabel: p.size.label.slice(0, 40),
									unit: p.size.unit,
									widthTenths: p.size.widthTenths,
									heightTenths: p.size.heightTenths,
									unitPence: p.unitPence,
									quantity: p.quantity,
									pricePence: p.unitPence * p.quantity,
									cropX: millionths(p.crop.x),
									cropY: millionths(p.crop.y),
									cropW: millionths(p.crop.w),
									cropH: millionths(p.crop.h),
									position
								}))
							);
						return { id: row.id, number, totalPence };
					});
				} catch (e) {
					if (dbErrno(e) !== ER_DUP_ENTRY || attempt === 4) throw e;
				}
			}
			throw new Error('unreachable');
		},

		byTokenHash: (tokenHash: string) => one(eq(clientOrder.tokenHash, tokenHash)),
		bySession: (sessionId: string) => one(eq(clientOrder.stripeSessionId, sessionId)),
		byId: (orderId: string) => one(eq(clientOrder.id, orderId)),

		async setSession(orderId: string, sessionId: string) {
			await db
				.update(clientOrder)
				.set({ stripeSessionId: sessionId })
				.where(eq(clientOrder.id, orderId));
		},

		/**
		 * Stripe confirmed payment, with the address collected on its page for prints. True only
		 * the first time (so emails go once).
		 */
		async markPaidOnline(
			orderId: string,
			paymentIntentId: string | null,
			shipping: Shipping | null = null
		) {
			const [result] = await db
				.update(clientOrder)
				.set({
					status: paidStatusSql,
					paidAt: ctx.now(),
					statusChangedAt: ctx.now(),
					stripePaymentIntentId: paymentIntentId,
					...shippingColumns(shipping)
				})
				.where(and(eq(clientOrder.id, orderId), eq(clientOrder.status, 'checkout')));
			return result.affectedRows === 1;
		},

		/** The order paid with this payment on this Stripe account, if any (refund events). */
		async byPayment(accountId: string, paymentIntentId: string) {
			const [row] = await db
				.select()
				.from(clientOrder)
				.where(
					and(
						eq(clientOrder.stripeAccountId, accountId),
						eq(clientOrder.stripePaymentIntentId, paymentIntentId)
					)
				);
			return row ? (await withItems(ctx, [row]))[0] : null;
		},

		/**
		 * Stripe reports a refund on the order's payment. In full: the order is refunded (true
		 * the first time). In part (only possible in the Stripe Dashboard): recorded, still paid.
		 */
		async applyStripeRefund(orderId: string, refundedPence: number, full: boolean) {
			if (!full) {
				await db
					.update(clientOrder)
					.set({ refundedPence })
					.where(and(eq(clientOrder.id, orderId), inArray(clientOrder.status, PAID_STATUSES)));
				return false;
			}
			const [result] = await db
				.update(clientOrder)
				.set({
					status: 'refunded',
					refundedPence,
					refundedAt: ctx.now(),
					statusChangedAt: ctx.now()
				})
				.where(and(eq(clientOrder.id, orderId), inArray(clientOrder.status, PAID_STATUSES)));
			return result.affectedRows === 1;
		},

		/**
		 * The bank sent a refund back: the money stayed with the photographer, so the order is
		 * paid again and its downloads unlock. True if it changed.
		 */
		async refundFailed(orderId: string, refundId: string) {
			const [result] = await db
				.update(clientOrder)
				.set({
					status: paidStatusSql,
					refundedPence: 0,
					refundedAt: null,
					stripeRefundId: null,
					statusChangedAt: ctx.now()
				})
				.where(
					and(
						eq(clientOrder.id, orderId),
						eq(clientOrder.status, 'refunded'),
						eq(clientOrder.payment, 'online'),
						// A Dashboard refund leaves no ID with us; ours must match.
						or(isNull(clientOrder.stripeRefundId), eq(clientOrder.stripeRefundId, refundId))
					)
				);
			return result.affectedRows === 1;
		},

		/** An online checkout that was never paid. Only ever removes unpaid checkouts. */
		async removeCheckout(orderId: string) {
			await db
				.delete(clientOrder)
				.where(and(eq(clientOrder.id, orderId), eq(clientOrder.status, 'checkout')));
		},

		/**
		 * Checkouts older than `before` whose Stripe page never opened (no session): nothing can
		 * have been paid. Ones with a session are settled with Stripe first (orders.ts).
		 */
		async removeNeverOpened(before: Date) {
			const [result] = await db
				.delete(clientOrder)
				.where(
					and(
						eq(clientOrder.status, 'checkout'),
						isNull(clientOrder.stripeSessionId),
						lt(clientOrder.createdAt, before)
					)
				);
			return result.affectedRows;
		},

		/** Checkouts older than `before` with a Stripe page, still unconfirmed (oldest 100). */
		async unconfirmed(before: Date) {
			const rows = await db
				.select()
				.from(clientOrder)
				.where(and(eq(clientOrder.status, 'checkout'), lt(clientOrder.createdAt, before)))
				.orderBy(asc(clientOrder.createdAt))
				.limit(100);
			return withItems(ctx, rows);
		},

		/** Claims the buyer's email with their link: true once per order. */
		async claimBuyerEmail(orderId: string) {
			const [result] = await db
				.update(clientOrder)
				.set({ buyerEmailedAt: ctx.now() })
				.where(and(eq(clientOrder.id, orderId), isNull(clientOrder.buyerEmailedAt)));
			return result.affectedRows === 1;
		},

		/** Records our refund's ID when Stripe's event marked the order refunded first. */
		async setRefundId(orderId: string, refundId: string) {
			await db
				.update(clientOrder)
				.set({ stripeRefundId: refundId })
				.where(and(eq(clientOrder.id, orderId), isNull(clientOrder.stripeRefundId)));
		},

		/**
		 * Whether the order's album still gives downloads: not deleted, taken down or expired,
		 * and the photographer not suspended. Read-only.
		 */
		async albumOpen(order: Pick<OrderRow, 'albumId' | 'photographerId'>) {
			const [row] = await db
				.select({ expiresAt: album.expiresAt })
				.from(album)
				.innerJoin(photographer, eq(photographer.id, album.photographerId))
				.where(
					and(
						eq(album.id, order.albumId),
						eq(album.photographerId, order.photographerId),
						isNull(album.deletedAt),
						isNull(album.takenDownAt),
						isNull(photographer.suspendedAt)
					)
				);
			return !!row && (!row.expiresAt || row.expiresAt > ctx.now());
		}
	};
}

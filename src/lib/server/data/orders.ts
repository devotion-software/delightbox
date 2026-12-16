import { and, asc, desc, eq, inArray, isNull, lt, ne, sql } from 'drizzle-orm';
import { owned, type Context } from './context.ts';
import { ER_DUP_ENTRY, NotFoundError, dbErrno } from './errors.ts';
import { album, clientOrder, clientOrderItem, photographer } from './schema.ts';

// Client orders (step 28): digital downloads bought from one album. Prices come from the
// server's quote (src/lib/prices.ts), never from the client.

export type OrderStatus = (typeof clientOrder.$inferSelect)['status'];
export type OrderRow = typeof clientOrder.$inferSelect;
export type OrderItemRow = typeof clientOrderItem.$inferSelect;
export type OrderWithItems = OrderRow & { items: OrderItemRow[] };

/** Statuses whose downloads are unlocked. */
export const PAID_STATUSES: OrderStatus[] = ['paid', 'in_progress', 'sent'];
export const FIRST_ORDER_NUMBER = 1001;

async function withItems(ctx: Context, orders: OrderRow[]): Promise<OrderWithItems[]> {
	if (orders.length === 0) return [];
	const items = await ctx.db
		.select()
		.from(clientOrderItem)
		.where(
			inArray(
				clientOrderItem.orderId,
				orders.map((o) => o.id)
			)
		)
		.orderBy(asc(clientOrderItem.position));
	return orders.map((o) => ({ ...o, items: items.filter((i) => i.orderId === o.id) }));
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
};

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
			const totalPence = input.lines.reduce((n, l) => n + l.pence, 0);
			// Two orders at once may pick the same number: the unique key refuses one; try again.
			for (let attempt = 0; attempt < 5; attempt++) {
				try {
					return await db.transaction(async (tx) => {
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
								stripeAccountId: input.stripeAccountId
							})
							.$returningId();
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

		/** Stripe confirmed payment. True only the first time (so emails go once). */
		async markPaidOnline(orderId: string, paymentIntentId: string | null) {
			const [result] = await db
				.update(clientOrder)
				.set({ status: 'paid', paidAt: ctx.now(), stripePaymentIntentId: paymentIntentId })
				.where(and(eq(clientOrder.id, orderId), eq(clientOrder.status, 'checkout')));
			return result.affectedRows === 1;
		},

		/** An online checkout that was never paid. Only ever removes unpaid checkouts. */
		async removeCheckout(orderId: string) {
			await db
				.delete(clientOrder)
				.where(and(eq(clientOrder.id, orderId), eq(clientOrder.status, 'checkout')));
		},

		/** Unpaid checkouts older than `before` (Stripe's page lasts an hour). */
		async removeAbandoned(before: Date) {
			const [result] = await db
				.delete(clientOrder)
				.where(and(eq(clientOrder.status, 'checkout'), lt(clientOrder.createdAt, before)));
			return result.affectedRows;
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

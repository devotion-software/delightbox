import { z } from 'zod';
import { plural } from '../format.ts';
import { formatPrice, priceBasket, type Basket } from '../prices.ts';
import { pricePrints, sizeText, type PrintLine } from '../price-list.ts';
import { addressLines, oneLine, shippingInput, trackingInput } from '../orders.ts';
import { brandFor } from './branding.ts';
import { ConflictError, InvalidInputError, parseInput } from './data/errors.ts';
import type { createDataLayer } from './data/layer.ts';
import {
	OrderStatusError,
	paidStatusOf,
	PAID_STATUSES,
	shippingOf,
	type OrderWithItems
} from './data/orders.ts';
import type { OutboxMessage } from './data/email-outbox.ts';
import {
	newOrderEmail,
	orderEmail,
	orderLinkEmail,
	orderUpdateEmail,
	refundFailedEmail
} from './email/templates.ts';
import { galleryPath, type Gallery } from './gallery-access.ts';
import { inAlbumOrder } from './photo-links.ts';
import { newToken, sha256 } from './secrets.ts';
import type { CheckoutState, PaymentEvent, SellerGateway } from './seller-gateway.ts';
import { printSaleOf, saleOf } from './selling.ts';
import { canPrint } from '../files.ts';
import { reportError } from './report-error.ts';

// Checkout and orders (step 28). The basket is priced again here from the album's current
// prices; online orders are paid on Stripe's page on the photographer's own account, others
// wait for the photographer to mark them paid (step 29). Kept free of environment settings so
// tests run it with a fake Stripe; stripe.ts wires it up. Step 29 adds the photographer's
// side: marking paid, cancelling, refunding and sending a new link.

type Data = Pick<
	ReturnType<typeof createDataLayer>,
	'forPhotographer' | 'clientOrders' | 'stripeRecords'
>;

/** The most one order can come to: Stripe's largest card payment in pounds, £999,999.99. */
export const MAX_ORDER_PENCE = 99_999_999;

/** Stripe's page lasts an hour (its minimum is 30 minutes). */
export const CHECKOUT_MINUTES = 60;

const buyerInput = z.strictObject({
	email: z.email('Enter your email address').max(254),
	name: oneLine(z.string().trim().min(1, 'Enter your name').max(200))
});

/** "the whole album", "3 photos", "2 prints", "3 photos and 2 prints". */
const itemCount = (o: OrderWithItems) => {
	const parts = [];
	if (o.items.some((i) => i.kind === 'album')) parts.push('the whole album');
	else if (o.items.length) parts.push(plural(o.items.length, 'photo'));
	if (o.printCopies) parts.push(plural(o.printCopies, 'print'));
	return parts.join(' and ');
};

/** The prints, one line each, for emails: "2 × Lustre, 10 × 8 in (PR_1.jpg)". */
const printSummary = (o: OrderWithItems) =>
	o.prints.map(
		(p) =>
			`${p.quantity} × ${p.productName}, ${sizeText({ label: p.sizeLabel, unit: p.unit, widthTenths: p.widthTenths, heightTenths: p.heightTenths })} (${p.filename})`
	);

/** Where the prints go, as one line, or null. */
const shipTo = (o: OrderWithItems) => {
	const s = shippingOf(o);
	return s ? addressLines(s).join(', ') : null;
};

export function createOrders(deps: {
	data: Data;
	gateway: SellerGateway | null;
	sendEmail: (message: OutboxMessage) => Promise<unknown>;
	origin: string;
	appName: string;
	now?: () => Date;
}) {
	const { data, origin } = deps;
	const now = deps.now ?? (() => new Date());
	const orderUrl = (token: string) => `${origin}/orders/${token}`;

	/** The album's photos in album order (only finished ones). */
	async function albumPhotos(photographerId: string, albumId: string) {
		const me = data.forPhotographer(photographerId);
		const [folders, photos] = await Promise.all([
			me.folders.list(albumId),
			me.photos.list(albumId)
		]);
		return inAlbumOrder(
			photos,
			folders.map((f) => f.id)
		);
	}

	/**
	 * The buyer's email with their private link, sent once per order: only a caller holding the
	 * token can send it (the buyer's return, or placing the order), whichever comes first after
	 * payment. Order links are stored hashed, so no later email can carry it.
	 */
	async function emailBuyerLink(order: OrderWithItems, token: string) {
		if (!(await data.clientOrders.claimBuyerEmail(order.id))) return;
		const me = await data.forPhotographer(order.photographerId).photographer.get();
		const settings = await data.forPhotographer(order.photographerId).selling.settings();
		const contact = await data.stripeRecords.contactOf(order.photographerId);
		const paid = PAID_STATUSES.includes(order.status);
		await deps.sendEmail({
			kind: 'order',
			priority: 1,
			to: order.buyerEmail,
			...orderEmail({
				brand: brandFor(me, origin),
				number: order.number,
				album: order.albumTitle,
				total: formatPrice(order.totalPence),
				itemCount: itemCount(order),
				url: orderUrl(token),
				instructions: paid ? null : settings.paymentInstructions,
				downloads: order.items.length > 0,
				prints: printSummary(order),
				shipTo: shipTo(order)
			}),
			photographerId: order.photographerId,
			fromName: me.businessName,
			replyTo: contact.email,
			// The link is a secret: the email body is wiped once sent.
			wipeAt: new Date(now().getTime() + 7 * 86_400_000)
		});
	}

	/** The photographer's "New order" email, when an order is placed or paid online. */
	async function emailPhotographerNewOrder(order: OrderWithItems) {
		const contact = await data.stripeRecords.contactOf(order.photographerId);
		await deps.sendEmail({
			kind: 'new_order',
			priority: 1,
			to: contact.email,
			...newOrderEmail({
				appName: deps.appName,
				number: order.number,
				album: order.albumTitle,
				buyer: `${order.buyerName} (${order.buyerEmail})`,
				total: formatPrice(order.totalPence),
				itemCount: itemCount(order),
				paid: PAID_STATUSES.includes(order.status),
				url: `${origin}/orders?order=${order.id}`,
				prints: printSummary(order),
				shipTo: shipTo(order)
			}),
			photographerId: order.photographerId
		});
	}

	const dateOf = (d: Date) =>
		d.toLocaleDateString('en-GB', {
			day: 'numeric',
			month: 'long',
			year: 'numeric',
			timeZone: 'Europe/London'
		});

	/** Tells the buyer about a change the photographer made, in the studio's branding. */
	async function emailUpdate(
		order: OrderWithItems,
		change: 'paid' | 'cancelled' | 'refunded' | 'started' | 'sent'
	) {
		const me = await data.forPhotographer(order.photographerId).photographer.get();
		const contact = await data.stripeRecords.contactOf(order.photographerId);
		await deps.sendEmail({
			kind: `order_${change}`,
			priority: 1,
			to: order.buyerEmail,
			...orderUpdateEmail({
				brand: brandFor(me, origin),
				change,
				number: order.number,
				album: order.albumTitle,
				total: formatPrice(order.totalPence),
				placedOn: dateOf(order.createdAt),
				downloads: order.items.length > 0,
				prints: order.prints.length > 0,
				tracking: order.tracking
			}),
			photographerId: order.photographerId,
			fromName: me.businessName,
			replyTo: contact.email
		});
	}

	/** Start and Mark sent apply to orders with prints only (step 34). */
	async function printOrder(photographerId: string, orderId: string) {
		const order = await data.forPhotographer(photographerId).orders.get(orderId);
		if (order.printCopies === 0)
			throw new ConflictError('no_prints', `Order #${order.number} has no prints to post.`);
		return order;
	}

	/** Applies what Stripe says about an order's payment page. */
	async function applyCheckout(order: OrderWithItems, state: CheckoutState, token: string | null) {
		if (order.status !== 'checkout') return 'unchanged';
		if (state.paid) {
			if (
				!(await data.clientOrders.markPaidOnline(order.id, state.paymentIntentId, state.shipping))
			)
				return 'unchanged';
			const paid = (await data.clientOrders.byId(order.id))!;
			await emailPhotographerNewOrder(paid);
			if (token) await emailBuyerLink(paid, token);
			return 'paid';
		}
		if (state.expired) {
			await data.clientOrders.removeCheckout(order.id);
			return 'removed';
		}
		return 'unchanged';
	}

	return {
		/**
		 * Places an order from a client's basket. Online: returns Stripe's payment page to open.
		 * Otherwise the order waits for payment and both emails go now. Either way the private
		 * order token is returned once, for the buyer's browser.
		 */
		async place(
			gallery: Gallery,
			key: string,
			input: Basket & {
				email: string;
				name: string;
				/** Prints (step 33), with their crops. */
				prints?: PrintLine[];
				/** Where to post prints; asked for when online payment is off. */
				/** Checked here (as `shipping`) only when needed. */
				shipping?: unknown;
			}
		) {
			const buyer = parseInput(buyerInput, { email: input.email, name: input.name });
			const sale = saleOf(gallery, deps.gateway !== null);
			const printSale = gallery.printOrdersEnabled
				? printSaleOf(
						gallery,
						await data.forPhotographer(gallery.photographerId).priceList.get(),
						deps.gateway !== null
					)
				: null;
			if (!sale && !printSale)
				throw new ConflictError('not_for_sale', 'This gallery is not selling anything.');
			if (!(sale ?? printSale)!.open)
				throw new ConflictError('cannot_sell', 'Photos cannot be bought right now.');
			const photos = await albumPhotos(gallery.photographerId, gallery.albumId);
			const quote = priceBasket(
				sale ?? { photoPricePence: null, albumPricePence: null },
				// Only files that can be downloaded (18 Dec 2026).
				photos.filter((p) => p.downloadable).map((p) => p.id),
				input
			);
			const wanted = input.prints ?? [];
			if (wanted.length && !printSale)
				throw new InvalidInputError('Prints cannot be ordered from this gallery', [
					{ path: ['prints'], message: 'Prints cannot be ordered from this gallery' }
				]);
			// Only files prints can be made from; a print of any other is dropped as "photo".
			const printQuote = printSale ? pricePrints(printSale, photos.filter(canPrint), wanted) : null;
			// The client saw a price for each print: if one no longer fits, ask them to look again.
			if (printQuote?.dropped.length)
				throw new InvalidInputError('Some prints in your basket have changed', [
					{
						path: ['prints'],
						message:
							'Some prints in your basket are no longer offered as they were. Open your basket to see them.'
					}
				]);
			const printLines = printQuote?.lines ?? [];
			if (quote.lines.length === 0 && printLines.length === 0)
				throw new InvalidInputError('Your basket is empty', [
					{ path: ['photoIds'], message: 'Your basket is empty' }
				]);
			const totalPence = quote.totalPence + (printLines.length ? printQuote!.totalPence : 0);
			if (totalPence > MAX_ORDER_PENCE)
				throw new InvalidInputError('This order is too large to pay in one go', [
					{ path: ['photoIds'], message: 'This order is too large to pay in one go' }
				]);
			const names = new Map(photos.map((p) => [p.id, p.filename]));
			const online = gallery.onlinePayment;
			// Prints paid their own way need an address now; Stripe's page asks for it otherwise.
			const shipping =
				printLines.length && !online
					? { ...parseInput(z.object({ shipping: shippingInput }), input).shipping, country: 'GB' }
					: null;
			const account = online
				? (await data.forPhotographer(gallery.photographerId).selling.settings()).account
				: null;
			if (online && (!deps.gateway || account?.status !== 'active'))
				throw new ConflictError('cannot_sell', 'Photos cannot be bought right now.');

			const token = newToken();
			const placed = await data.clientOrders.create({
				photographerId: gallery.photographerId,
				albumId: gallery.albumId,
				albumTitle: gallery.title,
				tokenHash: sha256(token),
				buyerEmail: buyer.email.toLowerCase(),
				buyerName: buyer.name,
				payment: online ? 'online' : 'offline',
				stripeAccountId: account?.stripeAccountId ?? null,
				prints: printLines.map((l) => ({
					photoId: l.photoId,
					filename: names.get(l.photoId) ?? 'Photo',
					productName: l.productName,
					size: l.size,
					unitPence: l.unitPence,
					quantity: l.quantity,
					crop: l.crop
				})),
				postagePence: printQuote?.postagePence ?? 0,
				shipping,
				lines: quote.lines.map((l) =>
					l.kind === 'album'
						? { kind: 'album', photoId: null, filename: null, pence: l.pence }
						: {
								kind: 'photo',
								photoId: l.photoId,
								filename: names.get(l.photoId) ?? null,
								pence: l.pence
							}
				)
			});

			if (!online) {
				const order = (await data.clientOrders.byId(placed.id))!;
				await emailBuyerLink(order, token);
				await emailPhotographerNewOrder(order);
				return { token, number: placed.number, payUrl: null };
			}

			const photoLines = quote.lines.filter((l) => l.kind === 'photo');
			const albumLine = quote.lines.find((l) => l.kind === 'album');
			try {
				const session = await deps.gateway!.createCheckout({
					accountId: account!.stripeAccountId,
					orderId: placed.id,
					description: `Order #${placed.number}: ${gallery.title}`,
					buyerEmail: buyer.email,
					lines: [
						...(albumLine
							? [{ name: `Whole album: ${gallery.title}`, unitPence: albumLine.pence, quantity: 1 }]
							: photoLines.length
								? [
										{
											name: `Photo download: ${gallery.title}`,
											unitPence: photoLines[0].pence,
											quantity: photoLines.length
										}
									]
								: []),
						...printLines.map((l) => ({
							name: `${l.productName}, ${sizeText(l.size)}: ${names.get(l.photoId) ?? 'Photo'}`.slice(
								0,
								250
							),
							unitPence: l.unitPence,
							quantity: l.quantity
						}))
					],
					postagePence: printLines.length ? printQuote!.postagePence : null,
					successUrl: `${orderUrl(token)}?paid`,
					cancelUrl: origin + galleryPath(gallery.studioSlug, gallery.slug, key),
					expiresAt: new Date(now().getTime() + CHECKOUT_MINUTES * 60_000)
				});
				await data.clientOrders.setSession(placed.id, session.sessionId);
				return { token, number: placed.number, payUrl: session.url };
			} catch (e) {
				await data.clientOrders.removeCheckout(placed.id);
				reportError(e, { source: 'orders', doing: `checkout for order ${placed.id}` });
				throw new ConflictError(
					'payment_unavailable',
					'Payment could not start. Please try again in a moment.'
				);
			}
		},

		/**
		 * The buyer's order by its private token, or null. An online order still on Stripe's
		 * page is checked with Stripe now (the buyer is back before the webhook).
		 */
		async open(token: string) {
			if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
			let order = await data.clientOrders.byTokenHash(sha256(token));
			if (!order) return null;
			if (
				order.status === 'checkout' &&
				order.stripeSessionId &&
				order.stripeAccountId &&
				deps.gateway
			) {
				const state = await deps.gateway
					.readCheckout(order.stripeAccountId, order.stripeSessionId)
					.catch(() => null);
				if (state) {
					const result = await applyCheckout(order, state, token);
					if (result === 'removed') return null;
					order = (await data.clientOrders.byId(order.id))!;
				}
			}
			// Paid online before the buyer came back (the webhook got there first): their email
			// with the link goes now. Sent once per order, whichever way it was paid.
			if (order.payment === 'online' && PAID_STATUSES.includes(order.status))
				await emailBuyerLink(order, token);
			return order;
		},

		/** A verified payment event from a photographer's account. */
		async handlePaymentEvent(event: PaymentEvent) {
			if (!event.accountId) return 'ignored';
			// Refunds, ours or made in the photographer's Stripe Dashboard (step 29). Orders are
			// found by payment on the event's own account only.
			if (event.chargeRefunded) {
				const r = event.chargeRefunded;
				const order = await data.clientOrders.byPayment(event.accountId, r.paymentIntentId);
				if (!order) return 'ignored';
				const changed = await data.clientOrders.applyStripeRefund(
					order.id,
					r.refundedPence,
					r.full
				);
				if (!r.full) return 'partly_refunded';
				if (!changed) return 'unchanged';
				await emailUpdate(order, 'refunded');
				return 'refunded';
			}
			if (event.refundFailed?.paymentIntentId) {
				const r = event.refundFailed;
				const order = await data.clientOrders.byPayment(event.accountId, r.paymentIntentId!);
				if (!order || !(await data.clientOrders.refundFailed(order.id, r.refundId)))
					return 'ignored';
				const contact = await data.stripeRecords.contactOf(order.photographerId);
				await deps.sendEmail({
					kind: 'refund_failed',
					priority: 1,
					to: contact.email,
					...refundFailedEmail({
						appName: deps.appName,
						number: order.number,
						buyer: `${order.buyerName} (${order.buyerEmail})`,
						url: `${origin}/orders?order=${order.id}`
					}),
					photographerId: order.photographerId
				});
				return 'refund_failed';
			}
			if (!event.checkout || !event.type.startsWith('checkout.session.')) return 'ignored';
			const order = await data.clientOrders.bySession(event.checkout.sessionId);
			// Only the account the order was placed on can pay or expire it.
			if (!order || order.stripeAccountId !== event.accountId) return 'ignored';
			return applyCheckout(order, event.checkout, null);
		},

		/** The photographer received payment their own way: downloads unlock. */
		async markPaid(photographerId: string, orderId: string) {
			const order = await data
				.forPhotographer(photographerId)
				.orders.changeStatus(
					orderId,
					['awaiting_payment'],
					paidStatusOf(await data.forPhotographer(photographerId).orders.get(orderId)),
					{ paidAt: now() }
				);
			await emailUpdate(order, 'paid');
			return order;
		},

		/** The photographer starts on the prints: Paid → In progress, and the buyer is told. */
		async start(photographerId: string, orderId: string) {
			await printOrder(photographerId, orderId);
			const order = await data
				.forPhotographer(photographerId)
				.orders.changeStatus(orderId, ['paid'], 'in_progress');
			await emailUpdate(order, 'started');
			return order;
		},

		/** The prints are posted, with tracking if given: Sent, and the buyer is told. */
		async send(photographerId: string, orderId: string, input: { tracking?: string | null }) {
			const { tracking } = parseInput(
				z.object({ tracking: trackingInput.nullish().transform((t) => t ?? null) }),
				input
			);
			await printOrder(photographerId, orderId);
			const order = await data
				.forPhotographer(photographerId)
				.orders.changeStatus(orderId, ['paid', 'in_progress'], 'sent', { tracking });
			await emailUpdate(order, 'sent');
			return order;
		},

		/** Corrects the tracking of a sent order. No email. */
		async setTracking(
			photographerId: string,
			orderId: string,
			input: { tracking?: string | null }
		) {
			const { tracking } = parseInput(
				z.object({ tracking: trackingInput.nullish().transform((t) => t ?? null) }),
				input
			);
			await printOrder(photographerId, orderId);
			return data.forPhotographer(photographerId).orders.setTracking(orderId, tracking);
		},

		/** An order never paid, called off. */
		async cancel(photographerId: string, orderId: string) {
			const order = await data
				.forPhotographer(photographerId)
				.orders.changeStatus(orderId, ['awaiting_payment'], 'cancelled');
			await emailUpdate(order, 'cancelled');
			return order;
		},

		/**
		 * A full refund. Paid online: refunded through Stripe on the photographer's account
		 * (made once, whatever the clicks). Paid their own way: they returned the money and
		 * this records it. Either way the downloads lock.
		 */
		async refund(photographerId: string, orderId: string) {
			const orders = data.forPhotographer(photographerId).orders;
			const order = await orders.get(orderId);
			if (!PAID_STATUSES.includes(order.status))
				throw new ConflictError('wrong_status', `Order #${order.number} is not paid.`);
			let stripeRefundId: string | null = null;
			if (order.payment === 'online') {
				if (!deps.gateway || !order.stripeAccountId || !order.stripePaymentIntentId)
					throw new ConflictError(
						'payment_unavailable',
						'Stripe is not available right now. Try again later, or refund it in your Stripe Dashboard.'
					);
				try {
					stripeRefundId = (
						await deps.gateway.refund({
							accountId: order.stripeAccountId,
							paymentIntentId: order.stripePaymentIntentId,
							orderId: order.id,
							// Repeated clicks make one refund; after a bounced refund the order was
							// reopened (a new status time), so a new refund is made.
							idempotencyKey: `order-refund-${order.id}-${(order.statusChangedAt ?? order.createdAt).getTime()}`
						})
					).refundId;
				} catch (e) {
					reportError(e, { source: 'orders', doing: `refund of order ${order.id}` });
					throw new ConflictError(
						'refund_failed',
						'Stripe did not make the refund. Try again, or refund it in your Stripe Dashboard.'
					);
				}
			}
			try {
				const refunded = await orders.changeStatus(orderId, PAID_STATUSES, 'refunded', {
					refundedAt: now(),
					refundedPence: order.totalPence,
					stripeRefundId
				});
				await emailUpdate(refunded, 'refunded');
				return refunded;
			} catch (e) {
				// Stripe's refund event got here first: it is refunded (and the buyer told).
				if (!(e instanceof OrderStatusError) || !stripeRefundId) throw e;
				if ((await orders.get(orderId)).status !== 'refunded') throw e;
				await data.clientOrders.setRefundId(orderId, stripeRefundId);
				return orders.get(orderId);
			}
		},

		/** Emails the buyer a new private link; the old one stops working. */
		async sendNewLink(photographerId: string, orderId: string) {
			const orders = data.forPhotographer(photographerId).orders;
			const order = await orders.get(orderId);
			const token = newToken();
			await orders.replaceToken(order.id, sha256(token));
			const me = await data.forPhotographer(photographerId).photographer.get();
			const contact = await data.stripeRecords.contactOf(photographerId);
			await deps.sendEmail({
				kind: 'order_link',
				priority: 1,
				to: order.buyerEmail,
				...orderLinkEmail({
					brand: brandFor(me, origin),
					number: order.number,
					album: order.albumTitle,
					url: orderUrl(token)
				}),
				photographerId,
				fromName: me.businessName,
				replyTo: contact.email,
				wipeAt: new Date(now().getTime() + 7 * 86_400_000)
			});
		},

		/**
		 * The photos an order unlocks, in album order: none until paid or once the album is
		 * gone; the whole album covers every downloadable photo in it now, including ones added
		 * later.
		 */
		async photosFor(order: OrderWithItems) {
			// Prints only: nothing to download.
			if (order.items.length === 0) return [];
			if (!PAID_STATUSES.includes(order.status)) return [];
			if (!(await data.clientOrders.albumOpen(order))) return [];
			const photos = await albumPhotos(order.photographerId, order.albumId);
			// The whole album: every file that can be downloaded now (18 Dec 2026). A photo bought
			// on its own stays the client's even if the photographer stops selling it later.
			if (order.items.some((i) => i.kind === 'album')) return photos.filter((p) => p.downloadable);
			const bought = new Set(order.items.map((i) => i.photoId));
			return photos.filter((p) => bought.has(p.id));
		},

		/**
		 * Online checkouts still unconfirmed two hours on (Stripe's page lasts one). Each is asked
		 * of Stripe first: paid ones are recorded (their webhook may have failed), expired ones
		 * removed. While Stripe cannot be asked, they are kept: never remove a paid order.
		 */
		async settleAbandoned() {
			const before = new Date(now().getTime() - 2 * CHECKOUT_MINUTES * 60_000);
			let settled = await data.clientOrders.removeNeverOpened(before);
			for (const order of await data.clientOrders.unconfirmed(before)) {
				if (!deps.gateway || !order.stripeAccountId || !order.stripeSessionId) continue;
				const state = await deps.gateway
					.readCheckout(order.stripeAccountId, order.stripeSessionId)
					.catch(() => null);
				if (state && (await applyCheckout(order, state, null)) !== 'unchanged') settled++;
			}
			return settled;
		}
	};
}

export type Orders = ReturnType<typeof createOrders>;

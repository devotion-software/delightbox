import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { ConflictError, InvalidInputError, NotFoundError } from './data/errors.ts';
import type { OutboxMessage } from './data/email-outbox.ts';
import { album, photographer, user } from './data/schema.ts';
import { insertPhoto, makeAccount, testDataLayer } from './data/test-fixtures.ts';
import { newId } from './ids.ts';
import { createOrders } from './orders.ts';
import { inAlbumOrder } from './photo-links.ts';
import { sha256 } from './secrets.ts';
import { createFakeSeller } from './seller-fake.ts';

// Checkout and orders (step 28): prices from the server, online orders paid on the fake
// Stripe (on return or by webhook, applied once), offline orders awaiting payment, what each
// order unlocks, and the emails. Tenancy of orders is in data/isolation.db.test.ts.

const env = testDataLayer();
afterAll(() => env.pool.end());

let stripe: ReturnType<typeof createFakeSeller>;
let sent: OutboxMessage[];
let orders: ReturnType<typeof createOrders>;

function wire(gateway: ReturnType<typeof createFakeSeller>['gateway'] | null) {
	orders = createOrders({
		data: env.data,
		gateway,
		sendEmail: (m) => {
			sent.push(m);
			return Promise.resolve();
		},
		origin: 'https://delightbox.test',
		appName: 'Delightbox',
		now: () => env.clock.now
	});
}

beforeEach(() => {
	env.clock.now = new Date();
	stripe = createFakeSeller();
	sent = [];
	wire(stripe.gateway);
});

/** A photographer with a sign-in (for emails) and a paid album, selling their own way. */
async function seller(name: string, how: 'offline' | 'online' = 'offline') {
	const a = await makeAccount(env, name);
	const userId = newId();
	const email = `${userId}@orders.test`;
	const now = new Date();
	await env.db.insert(user).values({ id: userId, name, email, createdAt: now, updatedAt: now });
	await env.db.update(photographer).set({ userId }).where(eq(photographer.id, a.id));
	const me = env.data.forPhotographer(a.id);
	if (how === 'offline')
		await me.selling.update({
			onlinePayment: false,
			paymentInstructions: 'Bank transfer 12-34-56'
		});
	else {
		const accountId = `acct_${a.id}`;
		await me.selling.saveAccount(accountId);
		await me.selling.setStatus(accountId, { status: 'active', detailsDue: false }, new Date());
	}
	await me.albums.update(a.albumId, {
		downloadMode: 'paid',
		photoPricePence: 300,
		albumPricePence: 800
	});
	const gallery = async () => (await env.data.findGalleryByKey(a.urlKey))!;
	return { ...a, email, gallery, accountId: `acct_${a.id}` };
}

const buyer = { email: 'Bea@Example.test', name: 'Bea Buyer' };

describe('offline orders', () => {
	it('wait for payment, priced by the server, with both emails', async () => {
		const a = await seller('Orders offline');
		const placed = await orders.place(await a.gallery(), a.urlKey, {
			photoIds: [a.photoIds[2], a.photoIds[0], 'zzzzzzzzzzzzzzzzzzzzzzzzz'],
			wholeAlbum: false,
			...buyer
		});
		expect(placed.payUrl).toBeNull();
		// The fixture's order is #1001.
		expect(placed.number).toBe(1002);
		const order = (await env.data.clientOrders.byTokenHash(sha256(placed.token)))!;
		expect(order).toMatchObject({
			status: 'awaiting_payment',
			payment: 'offline',
			totalPence: 600,
			buyerEmail: 'bea@example.test'
		});
		// In album order, unknown photos left out.
		const me = env.data.forPhotographer(a.id);
		const inOrder = inAlbumOrder(
			await me.photos.list(a.albumId),
			(await me.folders.list(a.albumId)).map((f) => f.id)
		)
			.map((p) => p.id)
			.filter((id) => id === a.photoIds[0] || id === a.photoIds[2]);
		expect(order.items.map((i) => i.photoId)).toEqual(inOrder);
		expect(await orders.photosFor(order)).toEqual([]);

		expect(sent.map((m) => [m.kind, m.to])).toEqual([
			['order', 'bea@example.test'],
			['new_order', a.email]
		]);
		expect(sent[0].subject).toBe('Your order #1002: how to pay');
		expect(sent[0].text).toContain('Bank transfer 12-34-56');
		expect(sent[0].text).toContain(`https://delightbox.test/orders/${placed.token}`);
		expect(sent[0].replyTo).toBe(a.email);
		expect(sent[0].wipeAt).toBeInstanceOf(Date);
		expect(sent[1].text).toContain('awaiting payment');
		// The photographer sees it.
		const list = await env.data.forPhotographer(a.id).orders.list(a.albumId);
		expect(list.map((o) => o.number)).toEqual([1002, 1001]);
	});

	it('refuse an empty basket, a bad email, a free album and a closed sale', async () => {
		const a = await seller('Orders refused');
		const g = await a.gallery();
		await expect(
			orders.place(g, a.urlKey, { photoIds: [], wholeAlbum: false, ...buyer })
		).rejects.toBeInstanceOf(InvalidInputError);
		await expect(
			orders.place(g, a.urlKey, {
				photoIds: [a.photoIds[0]],
				wholeAlbum: false,
				email: 'nope',
				name: 'X'
			})
		).rejects.toBeInstanceOf(InvalidInputError);
		await env.data.forPhotographer(a.id).selling.update({ onlinePayment: true });
		await expect(
			orders.place(await a.gallery(), a.urlKey, {
				photoIds: [a.photoIds[0]],
				wholeAlbum: false,
				...buyer
			})
		).rejects.toMatchObject({ code: 'cannot_sell' });
		await env.data.forPhotographer(a.id).albums.update(a.albumId, { downloadMode: 'free' });
		await expect(
			orders.place(await a.gallery(), a.urlKey, {
				photoIds: [a.photoIds[0]],
				wholeAlbum: false,
				...buyer
			})
		).rejects.toMatchObject({ code: 'not_for_sale' });
		expect(sent).toEqual([]);
	});
});

describe('online orders', () => {
	it('open Stripe on the photographer’s account; paid on return, emailed once', async () => {
		const a = await seller('Orders online', 'online');
		const placed = await orders.place(await a.gallery(), a.urlKey, {
			photoIds: [a.photoIds[1]],
			wholeAlbum: false,
			...buyer
		});
		const sessionId = placed.payUrl!.split('/').pop()!;
		const checkout = stripe.checkouts.get(sessionId)!;
		expect(checkout).toMatchObject({
			accountId: a.accountId,
			buyerEmail: buyer.email,
			lines: [{ unitPence: 300, quantity: 1 }],
			successUrl: `https://delightbox.test/orders/${placed.token}?paid`
		});
		// Not paid yet: hidden from the photographer, nothing emailed.
		expect(await env.data.forPhotographer(a.id).orders.list(a.albumId)).toHaveLength(1);
		expect(sent).toEqual([]);
		expect((await orders.open(placed.token))?.status).toBe('checkout');

		stripe.pay(sessionId);
		const paid = (await orders.open(placed.token))!;
		expect(paid).toMatchObject({ status: 'sent', stripePaymentIntentId: `pi_${sessionId}` });
		expect((await orders.photosFor(paid)).map((p) => p.id)).toEqual([a.photoIds[1]]);
		expect(sent.map((m) => m.kind)).toEqual(['new_order', 'order']);
		expect(sent[1].subject).toBe('Your photos from Orders online wedding are ready');

		// The webhook arriving afterwards changes nothing and emails nothing.
		const event = {
			eventId: 'evt_1',
			type: 'checkout.session.completed',
			accountId: a.accountId,
			checkout: stripe.pay(sessionId)
		};
		expect(await orders.handlePaymentEvent(event)).toBe('unchanged');
		await orders.open(placed.token);
		expect(sent).toHaveLength(2);
	});

	it('is paid by the webhook alone, only from its own account', async () => {
		const a = await seller('Orders webhook', 'online');
		const placed = await orders.place(await a.gallery(), a.urlKey, {
			photoIds: [],
			wholeAlbum: true,
			...buyer
		});
		const sessionId = placed.payUrl!.split('/').pop()!;
		expect(stripe.checkouts.get(sessionId)!.lines).toEqual([
			{ name: 'Whole album: Orders webhook wedding', unitPence: 800, quantity: 1 }
		]);
		const state = stripe.pay(sessionId);
		const event = { eventId: 'e', type: 'checkout.session.completed', checkout: state };
		expect(await orders.handlePaymentEvent({ ...event, accountId: 'acct_someone_else' })).toBe(
			'ignored'
		);
		expect(await orders.handlePaymentEvent({ ...event, accountId: a.accountId })).toBe('paid');
		const order = (await env.data.clientOrders.byTokenHash(sha256(placed.token)))!;
		expect(order.status).toBe('sent');
		// Without the token the webhook cannot email the buyer's link (the return page does);
		// the photographer is told either way.
		expect(sent.map((m) => m.kind)).toEqual(['new_order']);

		// The whole album covers photos added later.
		const later = await insertPhoto(env.db, a.id, a.albumId, null, 9);
		expect((await orders.photosFor(order)).map((p) => p.id)).toContain(later);
		// Never another album's photos.
		const other = await env.data.forPhotographer(a.id).photos.list(a.secondAlbumId);
		for (const p of other)
			expect((await orders.photosFor(order)).map((x) => x.id)).not.toContain(p.id);
	});

	it('an expired payment page removes the unpaid order', async () => {
		const a = await seller('Orders expired', 'online');
		const placed = await orders.place(await a.gallery(), a.urlKey, {
			photoIds: [a.photoIds[0]],
			wholeAlbum: false,
			...buyer
		});
		const sessionId = placed.payUrl!.split('/').pop()!;
		const state = stripe.expire(sessionId);
		expect(
			await orders.handlePaymentEvent({
				eventId: 'x',
				type: 'checkout.session.expired',
				accountId: a.accountId,
				checkout: state
			})
		).toBe('removed');
		expect(await orders.open(placed.token)).toBeNull();
	});

	it('when Stripe fails, no order is left behind', async () => {
		const a = await seller('Orders stripe down', 'online');
		stripe.settings.failCheckout = true;
		await expect(
			orders.place(await a.gallery(), a.urlKey, {
				photoIds: [a.photoIds[0]],
				wholeAlbum: false,
				...buyer
			})
		).rejects.toMatchObject({ code: 'payment_unavailable' });
		expect(await env.data.forPhotographer(a.id).orders.list(a.albumId)).toHaveLength(1);
	});

	it('needs Stripe switched on and the account active', async () => {
		const a = await seller('Orders no connect', 'online');
		wire(null);
		await expect(
			orders.place(await a.gallery(), a.urlKey, {
				photoIds: [a.photoIds[0]],
				wholeAlbum: false,
				...buyer
			})
		).rejects.toBeInstanceOf(ConflictError);
	});

	it('old checkouts are settled with Stripe: expired removed, paid kept, unknown kept', async () => {
		const a = await seller('Orders abandoned', 'online');
		const g = await a.gallery();
		const one = () =>
			orders.place(g, a.urlKey, { photoIds: [a.photoIds[0]], wholeAlbum: false, ...buyer });
		const expired = await one();
		const paidLate = await one();
		const unknown = await one();
		const sessionOf = (p: { payUrl: string | null }) => p.payUrl!.split('/').pop()!;
		stripe.expire(sessionOf(expired));
		// Paid, but the webhook never arrived and the buyer never came back.
		stripe.pay(sessionOf(paidLate));
		// Stripe cannot find this one (or cannot be reached).
		stripe.checkouts.delete(sessionOf(unknown));
		sent = [];

		env.clock.now = new Date(Date.now() + 3 * 3600_000);
		expect(await orders.settleAbandoned()).toBeGreaterThanOrEqual(2);
		const find = (p: { token: string }) => env.data.clientOrders.byTokenHash(sha256(p.token));
		expect(await find(expired)).toBeNull();
		expect((await find(paidLate))?.status).toBe('sent');
		expect((await find(unknown))?.status).toBe('checkout');
		// The photographer is told; the buyer's link email waits for their return.
		expect(sent.map((m) => m.kind)).toEqual(['new_order']);
	});
});

describe('order downloads', () => {
	it('stop when the album is deleted', async () => {
		const a = await seller('Orders album gone', 'online');
		const placed = await orders.place(await a.gallery(), a.urlKey, {
			photoIds: [a.photoIds[0]],
			wholeAlbum: false,
			...buyer
		});
		stripe.pay(placed.payUrl!.split('/').pop()!);
		const order = (await orders.open(placed.token))!;
		expect(await orders.photosFor(order)).toHaveLength(1);
		await env.data.forPhotographer(a.id).albums.delete(a.albumId);
		expect(await orders.photosFor(order)).toEqual([]);
	});

	it('ignore tokens of the wrong shape', async () => {
		expect(await orders.open('../etc')).toBeNull();
		expect(await orders.open('a'.repeat(32))).toBeNull();
	});
});

describe('the photographer’s actions (step 29)', () => {
	async function offlineOrder(name: string) {
		const a = await seller(name);
		const placed = await orders.place(await a.gallery(), a.urlKey, {
			photoIds: [a.photoIds[0]],
			wholeAlbum: false,
			...buyer
		});
		const order = (await env.data.clientOrders.byTokenHash(sha256(placed.token)))!;
		sent = [];
		return { a, placed, order };
	}

	async function paidOnline(name: string) {
		const a = await seller(name, 'online');
		const placed = await orders.place(await a.gallery(), a.urlKey, {
			photoIds: [a.photoIds[0]],
			wholeAlbum: false,
			...buyer
		});
		const sessionId = placed.payUrl!.split('/').pop()!;
		stripe.pay(sessionId);
		const order = (await orders.open(placed.token))!;
		sent = [];
		return { a, placed, order, paymentIntentId: `pi_${sessionId}` };
	}

	it('Mark paid unlocks downloads, once, and tells the buyer without the link', async () => {
		const { a, placed, order } = await offlineOrder('Actions mark paid');
		const me = env.data.forPhotographer(a.id);
		// The fixture's own order waits too.
		expect(await me.orders.waitingCount()).toBe(2);
		const paid = await orders.markPaid(a.id, order.id);
		expect(paid.status).toBe('sent');
		expect(paid.paidAt).toBeInstanceOf(Date);
		expect(await orders.photosFor(paid)).toHaveLength(1);
		expect(await me.orders.waitingCount()).toBe(1);
		expect(sent.map((m) => [m.kind, m.to])).toEqual([['order_paid', 'bea@example.test']]);
		expect(sent[0].subject).toBe(`Order #${placed.number} is paid: your photos are ready`);
		expect(sent[0].text).not.toContain('/orders/');

		// A second click changes nothing and emails nothing.
		await expect(orders.markPaid(a.id, order.id)).rejects.toMatchObject({ code: 'wrong_status' });
		await expect(orders.cancel(a.id, order.id)).rejects.toMatchObject({ code: 'wrong_status' });
		expect(sent).toHaveLength(1);
	});

	it('Cancel only before payment', async () => {
		const { a, order } = await offlineOrder('Actions cancel');
		const cancelled = await orders.cancel(a.id, order.id);
		expect(cancelled.status).toBe('cancelled');
		expect(sent.map((m) => m.kind)).toEqual(['order_cancelled']);
		await expect(orders.markPaid(a.id, order.id)).rejects.toMatchObject({ code: 'wrong_status' });
		await expect(orders.refund(a.id, order.id)).rejects.toMatchObject({ code: 'wrong_status' });
	});

	it('Mark refunded (paid their own way) locks downloads, no Stripe', async () => {
		const { a, order } = await offlineOrder('Actions mark refunded');
		await expect(orders.refund(a.id, order.id)).rejects.toMatchObject({ code: 'wrong_status' });
		await orders.markPaid(a.id, order.id);
		const refunded = await orders.refund(a.id, order.id);
		expect(refunded).toMatchObject({
			status: 'refunded',
			refundedPence: 300,
			stripeRefundId: null
		});
		expect(await orders.photosFor(refunded)).toEqual([]);
		expect(stripe.refunds).toEqual([]);
		expect(sent.map((m) => m.kind)).toEqual(['order_paid', 'order_refunded']);
		await expect(orders.refund(a.id, order.id)).rejects.toMatchObject({ code: 'wrong_status' });
	});

	it('Refund (paid online) refunds in full through Stripe on their account, once', async () => {
		const { a, order, paymentIntentId } = await paidOnline('Actions refund online');
		const refunded = await orders.refund(a.id, order.id);
		expect(stripe.refunds).toEqual([
			expect.objectContaining({ accountId: a.accountId, paymentIntentId, orderId: order.id })
		]);
		expect(refunded).toMatchObject({
			status: 'refunded',
			refundedPence: 300,
			stripeRefundId: stripe.refunds[0].refundId
		});
		expect(sent.map((m) => m.kind)).toEqual(['order_refunded']);

		// Stripe then reports the refund: nothing changes, no second email.
		const event = {
			eventId: 'evt_r',
			type: 'charge.refunded',
			accountId: a.accountId,
			checkout: null,
			chargeRefunded: { paymentIntentId, amountPence: 300, refundedPence: 300, full: true }
		};
		expect(await orders.handlePaymentEvent(event)).toBe('unchanged');
		expect(sent).toHaveLength(1);
	});

	it('a refund Stripe refuses leaves the order paid', async () => {
		const { a, order } = await paidOnline('Actions refund fails');
		stripe.settings.failRefund = true;
		await expect(orders.refund(a.id, order.id)).rejects.toMatchObject({ code: 'refund_failed' });
		expect((await env.data.clientOrders.byId(order.id))!.status).toBe('sent');
		wire(null);
		await expect(orders.refund(a.id, order.id)).rejects.toMatchObject({
			code: 'payment_unavailable'
		});
		expect(sent).toEqual([]);
	});

	it('refunds made in the Stripe Dashboard: in part recorded, in full refunded', async () => {
		const { a, order, paymentIntentId } = await paidOnline('Actions dashboard refund');
		const event = (refundedPence: number, full: boolean, accountId = a.accountId) => ({
			eventId: `evt_${refundedPence}`,
			type: 'charge.refunded',
			accountId,
			checkout: null,
			chargeRefunded: { paymentIntentId, amountPence: 300, refundedPence, full }
		});
		// Another account's event never touches the order.
		expect(await orders.handlePaymentEvent(event(300, true, 'acct_other'))).toBe('ignored');
		expect(await orders.handlePaymentEvent(event(100, false))).toBe('partly_refunded');
		let now = (await env.data.clientOrders.byId(order.id))!;
		expect(now).toMatchObject({ status: 'sent', refundedPence: 100 });
		expect(await orders.photosFor(now)).toHaveLength(1);

		expect(await orders.handlePaymentEvent(event(300, true))).toBe('refunded');
		now = (await env.data.clientOrders.byId(order.id))!;
		expect(now).toMatchObject({ status: 'refunded', refundedPence: 300 });
		expect(await orders.photosFor(now)).toEqual([]);
		expect(sent.map((m) => m.kind)).toEqual(['order_refunded']);
		expect(await orders.handlePaymentEvent(event(300, true))).toBe('unchanged');
	});

	it('a refund the bank sends back makes the order paid again and tells the photographer', async () => {
		const { a, order, paymentIntentId } = await paidOnline('Actions refund bounced');
		const refunded = await orders.refund(a.id, order.id);
		sent = [];
		const failed = (refundId: string) => ({
			eventId: `evt_f_${refundId}`,
			type: 'refund.failed',
			accountId: a.accountId,
			checkout: null,
			refundFailed: { refundId, paymentIntentId }
		});
		expect(await orders.handlePaymentEvent(failed('re_someone_else'))).toBe('ignored');
		expect(await orders.handlePaymentEvent(failed(refunded.stripeRefundId!))).toBe('refund_failed');
		const now = (await env.data.clientOrders.byId(order.id))!;
		expect(now).toMatchObject({ status: 'sent', refundedPence: 0, stripeRefundId: null });
		expect(await orders.photosFor(now)).toHaveLength(1);
		expect(sent.map((m) => [m.kind, m.to])).toEqual([['refund_failed', a.email]]);
	});

	it('when the webhook confirms payment first, the buyer still gets their link on return', async () => {
		const a = await seller('Review webhook first', 'online');
		const placed = await orders.place(await a.gallery(), a.urlKey, {
			photoIds: [a.photoIds[0]],
			wholeAlbum: false,
			...buyer
		});
		const state = stripe.pay(placed.payUrl!.split('/').pop()!);
		const event = { eventId: 'e1', type: 'checkout.session.completed', checkout: state };
		expect(await orders.handlePaymentEvent({ ...event, accountId: a.accountId })).toBe('paid');
		expect(sent.map((m) => m.kind)).toEqual(['new_order']);
		await orders.open(placed.token);
		expect(sent.map((m) => m.kind)).toEqual(['new_order', 'order']);
		expect(sent[1].text).toContain(`/orders/${placed.token}`);
		// Once only.
		await orders.open(placed.token);
		expect(sent).toHaveLength(2);
	});

	it('a refund Stripe’s event records first still succeeds, with its ID kept', async () => {
		const { a, order, paymentIntentId } = await paidOnline('Review refund race');
		const service = orders;
		wire({
			...stripe.gateway,
			async refund(input) {
				const result = await stripe.gateway.refund(input);
				await service.handlePaymentEvent({
					eventId: 'evt_race',
					type: 'charge.refunded',
					accountId: a.accountId,
					checkout: null,
					chargeRefunded: { paymentIntentId, amountPence: 300, refundedPence: 300, full: true }
				});
				return result;
			}
		});
		const refunded = await orders.refund(a.id, order.id);
		expect(refunded).toMatchObject({
			status: 'refunded',
			stripeRefundId: stripe.refunds[0].refundId
		});
		// The event told the buyer; the photographer's click did not tell them twice.
		expect(sent.map((m) => m.kind)).toEqual(['order_refunded']);
	});

	it('after a refund bounces, refunding again makes a new refund', async () => {
		const { a, order, paymentIntentId } = await paidOnline('Review refund again');
		const first = await orders.refund(a.id, order.id);
		env.clock.now = new Date(env.clock.now.getTime() + 86_400_000);
		await orders.handlePaymentEvent({
			eventId: 'evt_bounce',
			type: 'refund.failed',
			accountId: a.accountId,
			checkout: null,
			refundFailed: { refundId: first.stripeRefundId!, paymentIntentId }
		});
		const second = await orders.refund(a.id, order.id);
		expect(stripe.refunds).toHaveLength(2);
		expect(second.stripeRefundId).not.toBe(first.stripeRefundId);
	});

	it('a Dashboard refund that bounces reopens the order too', async () => {
		const { a, order, paymentIntentId } = await paidOnline('Review dashboard bounce');
		await orders.handlePaymentEvent({
			eventId: 'evt_dash',
			type: 'charge.refunded',
			accountId: a.accountId,
			checkout: null,
			chargeRefunded: { paymentIntentId, amountPence: 300, refundedPence: 300, full: true }
		});
		expect(
			await orders.handlePaymentEvent({
				eventId: 'evt_dash_bounce',
				type: 'refund.failed',
				accountId: a.accountId,
				checkout: null,
				refundFailed: { refundId: 're_made_in_dashboard', paymentIntentId }
			})
		).toBe('refund_failed');
		expect((await env.data.clientOrders.byId(order.id))!.status).toBe('sent');
	});

	it('Send a new link replaces the old one', async () => {
		const { a, placed, order } = await offlineOrder('Actions new link');
		await orders.sendNewLink(a.id, order.id);
		expect(await orders.open(placed.token)).toBeNull();
		expect(sent.map((m) => m.kind)).toEqual(['order_link']);
		const link = sent[0].text.match(/\/orders\/([A-Za-z0-9_-]+)/)![1];
		expect((await orders.open(link))?.id).toBe(order.id);
		expect(sent[0].wipeAt).toBeInstanceOf(Date);
	});
});

describe('orders with prints (step 33)', () => {
	/** A seller whose album also sells prints: 6 × 4 in at £5, 10 × 8 in at £15, £3.50 postage. */
	async function printSeller(name: string, how: 'offline' | 'online' = 'offline') {
		const a = await seller(name, how);
		const me = env.data.forPhotographer(a.id);
		const list = await me.priceList.replace({
			postagePence: 350,
			products: [
				{
					name: 'Lustre print',
					sizes: [
						{ label: '', unit: 'in', widthTenths: 60, heightTenths: 40, pricePence: 500 },
						{ label: '', unit: 'in', widthTenths: 100, heightTenths: 80, pricePence: 1500 }
					]
				}
			]
		});
		await me.albums.update(a.albumId, { printOrdersEnabled: true });
		const [small, large] = list.products[0].sizes;
		// The fixture's photos are 3:2 landscape: 6 × 4 fills them; 10 × 8 is cut from the middle.
		const prints = [
			{ id: 'a', photoId: a.photoIds[0], sizeId: small.id, quantity: 2, crop: FULL },
			{ id: 'b', photoId: a.photoIds[1], sizeId: large.id, quantity: 1, crop: TEN_BY_EIGHT }
		];
		return { ...a, me, small, large, prints };
	}
	const FULL = { x: 0, y: 0, w: 1, h: 1 };
	const TEN_BY_EIGHT = { x: 1 / 12, y: 0, w: 5 / 6, h: 1 };
	const address = {
		name: 'Bea Buyer',
		line1: '1 High Street',
		line2: '',
		city: 'Leeds',
		county: '',
		postcode: 'ls1 1aa'
	};

	it('offline: need a UK address, then wait for payment with prints and postage in the total', async () => {
		const a = await printSeller('Prints offline');
		const base = { photoIds: [a.photoIds[2]], wholeAlbum: false, ...buyer, prints: a.prints };
		// No address, then a bad postcode: refused, nothing placed.
		const noAddress = await orders
			.place(await a.gallery(), a.urlKey, base)
			.catch((e: unknown) => e);
		expect(noAddress).toBeInstanceOf(InvalidInputError);
		expect((noAddress as InvalidInputError).issues?.[0].path[0]).toBe('shipping');
		const badPostcode = await orders
			.place(await a.gallery(), a.urlKey, {
				...base,
				shipping: { ...address, postcode: '90210' }
			})
			.catch((e: unknown) => e);
		expect((badPostcode as InvalidInputError).issues).toEqual([
			{ path: ['shipping', 'postcode'], message: 'Enter a UK postcode, such as SW1A 1AA' }
		]);
		expect(await a.me.orders.list(a.albumId)).toHaveLength(1);

		const placed = await orders.place(await a.gallery(), a.urlKey, { ...base, shipping: address });
		const order = (await env.data.clientOrders.byTokenHash(sha256(placed.token)))!;
		// 1 download £3 + 2 × £5 + 1 × £15 + £3.50 postage.
		expect(order).toMatchObject({
			status: 'awaiting_payment',
			totalPence: 300 + 1000 + 1500 + 350,
			postagePence: 350,
			printCopies: 3,
			shipName: 'Bea Buyer',
			shipLine2: null,
			shipCity: 'Leeds',
			shipPostcode: 'LS1 1AA',
			shipCountry: 'GB'
		});
		expect(
			order.prints.map((p) => [p.photoId, p.widthTenths, p.quantity, p.unitPence, p.pricePence])
		).toEqual([
			[a.photoIds[0], 60, 2, 500, 1000],
			[a.photoIds[1], 100, 1, 1500, 1500]
		]);
		expect(order.prints[1]).toMatchObject({
			productName: 'Lustre print',
			cropX: 83_333,
			cropY: 0,
			cropW: 833_333,
			cropH: 1_000_000
		});
		// The emails list the prints and where they go.
		expect(sent.map((m) => m.kind)).toEqual(['order', 'new_order']);
		expect(sent[0].text).toContain('2 × Lustre print, 6 × 4 in');
		expect(sent[0].text).toContain('Bea Buyer, 1 High Street, Leeds, LS1 1AA');
		expect(sent[1].text).toContain('ordered 1 photo and 3 prints');
		expect(sent[1].text).toContain('Post to: Bea Buyer, 1 High Street, Leeds, LS1 1AA');

		// Marked paid: it stops at Paid for posting, and the download unlocks.
		const paid = await orders.markPaid(a.id, order.id);
		expect(paid.status).toBe('paid');
		expect((await orders.photosFor(paid)).map((p) => p.id)).toEqual([a.photoIds[2]]);
		expect(sent.at(-1)?.text).toContain('will post your prints');
	});

	it('online: Stripe asks for the address and adds postage once; paid stops at Paid', async () => {
		const a = await printSeller('Prints online', 'online');
		const placed = await orders.place(await a.gallery(), a.urlKey, {
			photoIds: [],
			wholeAlbum: false,
			...buyer,
			prints: a.prints,
			// Ignored online: Stripe's page collects it.
			shipping: { postcode: 'nonsense' }
		});
		const sessionId = placed.payUrl!.split('/').pop()!;
		const checkout = stripe.checkouts.get(sessionId)!;
		expect(checkout.postagePence).toBe(350);
		expect(checkout.lines).toEqual([
			{
				name: 'Lustre print, 6 × 4 in: ' + checkout.lines[0].name.split(': ')[1],
				unitPence: 500,
				quantity: 2
			},
			expect.objectContaining({ unitPence: 1500, quantity: 1 })
		]);
		expect(checkout.lines[1].name).toMatch(/^Lustre print, 10 × 8 in: /);

		stripe.pay(sessionId);
		const paid = (await orders.open(placed.token))!;
		expect(paid).toMatchObject({
			status: 'paid',
			totalPence: 1000 + 1500 + 350,
			shipName: 'Priya Shah',
			shipPostcode: 'BS1 4DJ',
			shipCountry: 'GB'
		});
		// Prints only: nothing to download.
		expect(await orders.photosFor(paid)).toEqual([]);
		expect(sent.map((m) => m.kind)).toEqual(['new_order', 'order']);
		expect(sent[0].text).toContain('Post to: Priya Shah, 12 Orchard Lane, Bristol, BS1 4DJ');
		expect(sent[1].subject).toBe(`Your print order #${paid.number} is paid`);
		expect(sent[1].text).not.toContain('Download');

		// A refund that bounces reopens it at Paid, not Sent.
		const refunded = await orders.refund(a.id, paid.id);
		expect(refunded.status).toBe('refunded');
		expect(await env.data.clientOrders.refundFailed(paid.id, refunded.stripeRefundId!)).toBe(true);
		expect((await a.me.orders.get(paid.id)).status).toBe('paid');
	});

	it('downloads only still go straight to Sent and Stripe asks for no address', async () => {
		const a = await printSeller('Prints digital', 'online');
		const placed = await orders.place(await a.gallery(), a.urlKey, {
			photoIds: [a.photoIds[0]],
			wholeAlbum: false,
			...buyer
		});
		const sessionId = placed.payUrl!.split('/').pop()!;
		expect(stripe.checkouts.get(sessionId)!.postagePence).toBeNull();
		stripe.pay(sessionId);
		expect(await orders.open(placed.token)).toMatchObject({ status: 'sent', shipName: null });
	});

	it('refuse prints that are off, changed or badly cropped', async () => {
		const a = await printSeller('Prints refused');
		const place = async (prints: typeof a.prints) =>
			orders
				.place(await a.gallery(), a.urlKey, {
					photoIds: [],
					wholeAlbum: false,
					...buyer,
					prints,
					shipping: address
				})
				.catch((e: unknown) => e);
		// A crop the wrong shape for its size.
		const badCrop = await place([{ ...a.prints[1], crop: FULL }]);
		expect((badCrop as InvalidInputError).issues?.[0].path).toEqual(['prints']);
		// A size no longer for sale since the client chose it.
		await a.me.priceList.replace({
			postagePence: 350,
			products: [
				{
					id: (await a.me.priceList.get()).products[0].id,
					name: 'Lustre print',
					sizes: [{ ...a.small, pricePence: 500 }]
				}
			]
		});
		expect(await place(a.prints)).toBeInstanceOf(InvalidInputError);
		// One print line still fits.
		const ok = await place([a.prints[0]]);
		expect((ok as { number: number }).number).toBeGreaterThan(1001);
		// Prints switched off: refused.
		await a.me.albums.update(a.albumId, { printOrdersEnabled: false });
		expect(await place([a.prints[0]])).toBeInstanceOf(InvalidInputError);
		expect(await a.me.orders.list(a.albumId)).toHaveLength(2);
	});

	it('fulfilment (step 34): Start, Mark sent with tracking, emails, and tracking changes', async () => {
		const a = await printSeller('Prints fulfil');
		const placed = await orders.place(await a.gallery(), a.urlKey, {
			photoIds: [],
			wholeAlbum: false,
			...buyer,
			prints: a.prints,
			shipping: address
		});
		const order = (await env.data.clientOrders.byTokenHash(sha256(placed.token)))!;
		// Not before it is paid.
		await expect(orders.start(a.id, order.id)).rejects.toBeInstanceOf(ConflictError);
		await orders.markPaid(a.id, order.id);
		sent = [];

		const started = await orders.start(a.id, order.id);
		expect(started.status).toBe('in_progress');
		expect(sent.map((m) => [m.kind, m.to])).toEqual([['order_started', 'bea@example.test']]);
		expect(sent[0].subject).toBe(`Order #${order.number}: your prints are being prepared`);
		// Twice: refused, no second email.
		await expect(orders.start(a.id, order.id)).rejects.toThrow('in progress');
		expect(sent).toHaveLength(1);

		// A bad tracking link: refused, still in progress.
		await expect(
			orders.send(a.id, order.id, { tracking: 'http://track.example/1' })
		).rejects.toBeInstanceOf(InvalidInputError);
		const shipped = await orders.send(a.id, order.id, { tracking: ' AB123456789GB ' });
		expect(shipped).toMatchObject({ status: 'sent', tracking: 'AB123456789GB' });
		expect(sent.at(-1)).toMatchObject({ kind: 'order_sent' });
		expect(sent.at(-1)!.text).toContain('Tracking: AB123456789GB');
		expect(sent.at(-1)!.subject).toBe(`Order #${order.number}: your prints are on their way`);
		await expect(orders.send(a.id, order.id, {})).rejects.toThrow('sent');

		// Correcting the tracking: saved, no email; cleared to none.
		const count = sent.length;
		expect(
			(await orders.setTracking(a.id, order.id, { tracking: 'https://track.example/AB1' })).tracking
		).toBe('https://track.example/AB1');
		expect((await orders.setTracking(a.id, order.id, { tracking: '' })).tracking).toBeNull();
		expect(sent).toHaveLength(count);

		// Refunds still work from Sent.
		expect((await orders.refund(a.id, order.id)).status).toBe('refunded');
		await expect(orders.setTracking(a.id, order.id, { tracking: 'AB1' })).rejects.toBeInstanceOf(
			ConflictError
		);
	});

	it('Mark sent works straight from Paid; downloads-only orders have nothing to post', async () => {
		const a = await printSeller('Prints straight');
		const place = async (body: object) =>
			(await env.data.clientOrders.byTokenHash(
				sha256(
					(
						await orders.place(await a.gallery(), a.urlKey, {
							photoIds: [],
							wholeAlbum: false,
							...buyer,
							...body
						})
					).token
				)
			))!;
		const prints = await place({ prints: [a.prints[0]], shipping: address });
		await orders.markPaid(a.id, prints.id);
		expect((await orders.send(a.id, prints.id, {})).tracking).toBeNull();

		const digital = await place({ photoIds: [a.photoIds[0]] });
		await orders.markPaid(a.id, digital.id);
		const refused = await orders.start(a.id, digital.id).catch((e: unknown) => e);
		expect(refused).toMatchObject({ code: 'no_prints' });
		expect(await orders.send(a.id, digital.id, {}).catch((e: unknown) => e)).toMatchObject({
			code: 'no_prints'
		});
		// Another photographer cannot touch it.
		const other = await printSeller('Prints other');
		await expect(orders.start(other.id, prints.id)).rejects.toBeInstanceOf(NotFoundError);
		await expect(orders.send(other.id, prints.id, {})).rejects.toBeInstanceOf(NotFoundError);
	});

	// Phase 5's "done when" (step 35): test orders reach Sent with online payment both on and
	// off, with each email sent.
	it('done when: an online print order reaches Sent, with every email', async () => {
		const a = await printSeller('Done online', 'online');
		const placed = await orders.place(await a.gallery(), a.urlKey, {
			photoIds: [a.photoIds[2]],
			wholeAlbum: false,
			...buyer,
			prints: a.prints
		});
		stripe.pay(placed.payUrl!.split('/').pop()!);
		const paid = (await orders.open(placed.token))!;
		expect(paid.status).toBe('paid');
		await orders.start(a.id, paid.id);
		await orders.send(a.id, paid.id, { tracking: 'https://track.example/1' });
		expect((await a.me.orders.get(paid.id)).status).toBe('sent');
		expect(sent.map((m) => [m.kind, m.to === a.email ? 'photographer' : m.to])).toEqual([
			['new_order', 'photographer'],
			['order', 'bea@example.test'],
			['order_started', 'bea@example.test'],
			['order_sent', 'bea@example.test']
		]);
		expect(sent[0].text).toContain('Post to: Priya Shah');
		expect(sent[1].text).toContain(placed.token);
		expect(sent[3].text).toContain('https://track.example/1');
	});

	it('done when: a print order paid their own way reaches Sent, with every email', async () => {
		const a = await printSeller('Done offline');
		const placed = await orders.place(await a.gallery(), a.urlKey, {
			photoIds: [],
			wholeAlbum: false,
			...buyer,
			prints: a.prints,
			shipping: address
		});
		const order = (await env.data.clientOrders.byTokenHash(sha256(placed.token)))!;
		await orders.markPaid(a.id, order.id);
		await orders.start(a.id, order.id);
		await orders.send(a.id, order.id, {});
		expect((await a.me.orders.get(order.id)).status).toBe('sent');
		expect(sent.map((m) => [m.kind, m.to === a.email ? 'photographer' : m.to])).toEqual([
			['order', 'bea@example.test'],
			['new_order', 'photographer'],
			['order_paid', 'bea@example.test'],
			['order_started', 'bea@example.test'],
			['order_sent', 'bea@example.test']
		]);
		expect(sent[0].subject).toBe(`Your order #${order.number}: how to pay`);
		expect(sent[4].text).not.toContain('Tracking');
	});

	it('an album is not purged while a print order from it waits to be posted', async () => {
		const a = await printSeller('Prints kept');
		const placed = await orders.place(await a.gallery(), a.urlKey, {
			photoIds: [],
			wholeAlbum: false,
			...buyer,
			prints: [a.prints[0]],
			shipping: address
		});
		const order = (await env.data.clientOrders.byTokenHash(sha256(placed.token)))!;
		await orders.markPaid(a.id, order.id);
		// Deleted long ago: past the restore window.
		await a.me.albums.delete(a.albumId);
		await env.db
			.update(album)
			.set({ deletedAt: new Date(Date.now() - 365 * 86_400_000) })
			.where(eq(album.id, a.albumId));
		const due = async () =>
			(await env.data.housekeeping.expiredAlbums(100_000)).map((r) => r.albumId);
		expect(await due()).not.toContain(a.albumId);
		// Its print files still have their photo.
		expect(
			(await a.me.photos.forPrints(a.albumId, [a.prints[0].photoId])).map((p) => p.id)
		).toEqual([a.prints[0].photoId]);
		await orders.start(a.id, order.id);
		expect(await due()).not.toContain(a.albumId);
		await orders.send(a.id, order.id, {});
		expect(await due()).toContain(a.albumId);
	});
});

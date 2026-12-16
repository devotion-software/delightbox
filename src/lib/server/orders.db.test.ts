import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { ConflictError, InvalidInputError } from './data/errors.ts';
import type { OutboxMessage } from './data/email-outbox.ts';
import { photographer, user } from './data/schema.ts';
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
		expect(paid).toMatchObject({ status: 'paid', stripePaymentIntentId: `pi_${sessionId}` });
		expect((await orders.photosFor(paid)).map((p) => p.id)).toEqual([a.photoIds[1]]);
		expect(sent.map((m) => m.kind)).toEqual(['order', 'new_order']);
		expect(sent[0].subject).toBe('Your photos from Orders online wedding are ready');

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
		expect(order.status).toBe('paid');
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

	it('abandoned checkouts are cleared after two hours', async () => {
		const a = await seller('Orders abandoned', 'online');
		const placed = await orders.place(await a.gallery(), a.urlKey, {
			photoIds: [a.photoIds[0]],
			wholeAlbum: false,
			...buyer
		});
		env.clock.now = new Date(Date.now() + 3 * 3600_000);
		expect(await orders.removeAbandoned()).toBeGreaterThanOrEqual(1);
		expect(await env.data.clientOrders.byTokenHash(sha256(placed.token))).toBeNull();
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

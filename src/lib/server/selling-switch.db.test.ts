import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { ConflictError } from './data/errors.ts';
import { album, clientOrder } from './data/schema.ts';
import { makeAccount, testDataLayer } from './data/test-fixtures.ts';
import { createFakeSeller } from './seller-fake.ts';
import { createSelling } from './selling.ts';

// Turning selling off for a whole account (owner, 18 Dec 2026): waits until no order needs
// the photographer, pauses paid albums and prints for clients without changing the albums,
// and stops new orders. Tenancy: data/isolation.db.test.ts.

const env = testDataLayer();
afterAll(() => env.pool.end());

const selling = createSelling({
	data: env.data,
	gateway: createFakeSeller().gateway,
	origin: 'https://delightbox.test'
});

/** An account selling its own way, with the fixture's waiting order dealt with. */
async function account(name: string) {
	const a = await makeAccount(env, name);
	await a.me.selling.update({ onlinePayment: false, paymentInstructions: 'Bank transfer' });
	await a.me.albums.update(a.albumId, { downloadMode: 'paid', photoPricePence: 300 });
	await env.db
		.update(clientOrder)
		.set({ status: 'sent' })
		.where(eq(clientOrder.photographerId, a.id));
	return a;
}

const newOrder = (a: Awaited<ReturnType<typeof account>>, n: string) =>
	env.data.clientOrders.create({
		photographerId: a.id,
		albumId: a.albumId,
		albumTitle: 'Album',
		tokenHash: n.padEnd(64, '0'),
		buyerEmail: 'bea@example.test',
		buyerName: 'Bea',
		payment: 'offline',
		stripeAccountId: null,
		lines: [{ kind: 'photo', photoId: a.photoIds[0], filename: 'a.jpg', pence: 300 }]
	});

describe('turning selling off', () => {
	it('is on for new accounts', async () => {
		const a = await makeAccount(env, 'Switch default');
		expect((await a.me.selling.settings()).sellingEnabled).toBe(true);
	});

	it('waits while an order needs the photographer', async () => {
		const a = await makeAccount(env, 'Switch waiting');
		// The fixture's order is awaiting payment.
		await expect(a.me.selling.setEnabled(false)).rejects.toThrow(/Finish or cancel the order/);
		expect((await a.me.selling.settings()).sellingEnabled).toBe(true);
	});

	it('waits while a client is paying on Stripe, but not for one left over two hours ago', async () => {
		const a = await account('Switch paying');
		const order = await newOrder(a, `pay${a.id}`);
		await env.db
			.update(clientOrder)
			.set({ status: 'checkout' })
			.where(eq(clientOrder.id, order.id));
		await expect(a.me.selling.setEnabled(false)).rejects.toThrow(ConflictError);
		await env.db
			.update(clientOrder)
			.set({ createdAt: new Date(Date.now() - 3 * 3600_000) })
			.where(eq(clientOrder.id, order.id));
		await a.me.selling.setEnabled(false);
		expect((await a.me.selling.settings()).sellingEnabled).toBe(false);
	});

	it('pauses paid downloads and prints for clients; the album keeps its settings', async () => {
		const a = await account('Switch pause');
		await env.db.update(album).set({ printOrdersEnabled: true }).where(eq(album.id, a.albumId));
		await a.me.selling.setEnabled(false);

		const gallery = (await env.data.findGalleryByKey(a.urlKey))!;
		expect(gallery).toMatchObject({ downloadMode: 'off', printOrdersEnabled: false });
		expect(await a.me.albums.get(a.albumId)).toMatchObject({
			downloadMode: 'paid',
			photoPricePence: 300,
			printOrdersEnabled: true
		});
		expect((await selling.view(a.id)).block).toBe('selling_off');
		await expect(selling.assertCanSell(a.id)).rejects.toThrow(
			'Selling is turned off for your account.'
		);

		// No new orders, even from a gallery looked up before selling was turned off.
		await expect(newOrder(a, `new${a.id}`)).rejects.toThrow(ConflictError);

		await a.me.selling.setEnabled(true);
		expect(await env.data.findGalleryByKey(a.urlKey)).toMatchObject({
			downloadMode: 'paid',
			printOrdersEnabled: true
		});
		expect((await selling.view(a.id)).block).toBeNull();
	});

	it("one photographer's switch changes only their own account and galleries", async () => {
		const a = await account('Switch mine');
		const b = await account('Switch theirs');
		await b.me.selling.setEnabled(false);
		expect((await a.me.selling.settings()).sellingEnabled).toBe(true);
		expect((await env.data.findGalleryByKey(a.urlKey))!.downloadMode).toBe('paid');
		// A's waiting order does not stop B, and B's switch did not touch A's orders.
		await newOrder(a, `mine${a.id}`);
		await expect(b.me.selling.setEnabled(true)).resolves.toBeUndefined();
	});

	it('free downloads stay free', async () => {
		const a = await account('Switch free');
		await a.me.albums.update(a.albumId, { downloadMode: 'free' });
		await a.me.selling.setEnabled(false);
		expect((await env.data.findGalleryByKey(a.urlKey))!.downloadMode).toBe('free');
	});
});

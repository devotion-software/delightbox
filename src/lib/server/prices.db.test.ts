import { afterAll, describe, expect, it } from 'vitest';
import { InvalidInputError } from './data/errors.ts';
import { makeAccount, testDataLayer } from './data/test-fixtures.ts';
import { saleOf } from './selling.ts';
import { priceBasket } from '../prices.ts';

// Paid downloads (step 27): album prices and their rules, the default prices, what a client
// gallery says about the sale, and that one photographer cannot change another's prices.

const env = testDataLayer();
afterAll(() => env.pool.end());

describe('album prices', () => {
	it('a paid album needs a price per photo', async () => {
		const a = await makeAccount(env, 'Prices needed');
		const albums = env.data.forPhotographer(a.id).albums;
		await expect(albums.update(a.albumId, { downloadMode: 'paid' })).rejects.toBeInstanceOf(
			InvalidInputError
		);
		expect((await albums.get(a.albumId)).downloadMode).toBe('free');
		const paid = await albums.update(a.albumId, { downloadMode: 'paid', photoPricePence: 350 });
		expect(paid).toMatchObject({
			downloadMode: 'paid',
			photoPricePence: 350,
			albumPricePence: null
		});
		// The price can't be taken away while the album is paid.
		await expect(albums.update(a.albumId, { photoPricePence: null })).rejects.toBeInstanceOf(
			InvalidInputError
		);
		// Back to free: the prices stay for next time.
		expect(await albums.update(a.albumId, { downloadMode: 'free' })).toMatchObject({
			downloadMode: 'free',
			photoPricePence: 350
		});
	});

	it('refuses prices out of range, and a whole album not dearer than one photo', async () => {
		const a = await makeAccount(env, 'Prices range');
		const albums = env.data.forPhotographer(a.id).albums;
		for (const bad of [
			{ photoPricePence: 29 },
			{ photoPricePence: 1_000_001 },
			{ photoPricePence: 2.5 },
			{ photoPricePence: 500, albumPricePence: 500 }
		])
			await expect(
				albums.update(a.albumId, { downloadMode: 'paid', ...bad })
			).rejects.toBeInstanceOf(InvalidInputError);
		expect(
			await albums.update(a.albumId, {
				downloadMode: 'paid',
				photoPricePence: 30,
				albumPricePence: 1_000_000
			})
		).toMatchObject({ photoPricePence: 30, albumPricePence: 1_000_000 });
		await expect(albums.update(a.albumId, { albumPricePence: 20 })).rejects.toBeInstanceOf(
			InvalidInputError
		);
	});

	it('a new paid album starts from the default prices', async () => {
		const a = await makeAccount(env, 'Prices defaults');
		const me = env.data.forPhotographer(a.id);
		await me.selling.update({ defaultPhotoPricePence: 400, defaultAlbumPricePence: 4500 });
		expect(await me.selling.settings()).toMatchObject({
			defaultPhotoPricePence: 400,
			defaultAlbumPricePence: 4500
		});
		expect(await me.albums.update(a.albumId, { downloadMode: 'paid' })).toMatchObject({
			photoPricePence: 400,
			albumPricePence: 4500
		});
		// Prices given with the change win over the defaults.
		expect(
			await me.albums.update(a.secondAlbumId, { downloadMode: 'paid', photoPricePence: 250 })
		).toMatchObject({ photoPricePence: 250, albumPricePence: 4500 });
	});

	it('checks default prices like album prices', async () => {
		const a = await makeAccount(env, 'Prices default rules');
		const selling = env.data.forPhotographer(a.id).selling;
		await selling.update({ defaultPhotoPricePence: 500 });
		await expect(selling.update({ defaultAlbumPricePence: 400 })).rejects.toBeInstanceOf(
			InvalidInputError
		);
		await expect(selling.update({ defaultPhotoPricePence: 10 })).rejects.toBeInstanceOf(
			InvalidInputError
		);
		await selling.update({ defaultPhotoPricePence: null });
		expect((await selling.settings()).defaultPhotoPricePence).toBeNull();
	});

	it('one photographer cannot change another’s prices', async () => {
		const a = await makeAccount(env, 'Prices owner');
		const b = await makeAccount(env, 'Prices other');
		await expect(
			env.data
				.forPhotographer(b.id)
				.albums.update(a.albumId, { downloadMode: 'paid', photoPricePence: 30 })
		).rejects.toThrow();
		expect(await env.data.forPhotographer(a.id).albums.get(a.albumId)).toMatchObject({
			downloadMode: 'free',
			photoPricePence: null
		});
	});
});

describe('client gallery sale', () => {
	it('shows prices for a paid album, open only when the photographer can sell', async () => {
		const a = await makeAccount(env, 'Prices gallery');
		const me = env.data.forPhotographer(a.id);
		expect(saleOf((await env.data.findGalleryByKey(a.urlKey))!, false)).toBeNull();

		await me.albums.update(a.albumId, {
			downloadMode: 'paid',
			photoPricePence: 300,
			albumPricePence: 2000
		});
		let gallery = (await env.data.findGalleryByKey(a.urlKey))!;
		// Online payment on, Stripe not connected: prices show, buying is closed.
		expect(saleOf(gallery, true)).toEqual({
			photoPricePence: 300,
			albumPricePence: 2000,
			open: false,
			online: true
		});

		await me.selling.update({ onlinePayment: false, paymentInstructions: 'Bank transfer' });
		gallery = (await env.data.findGalleryByKey(a.urlKey))!;
		expect(saleOf(gallery, false)?.open).toBe(true);

		// The gallery never carries the instructions themselves, only whether there are some.
		expect(gallery).not.toHaveProperty('paymentInstructions');
		const quote = priceBasket(gallery, a.photoIds, {
			photoIds: [a.photoIds[0], a.photoIds[2]],
			wholeAlbum: false
		});
		expect(quote.totalPence).toBe(600);
	});
});

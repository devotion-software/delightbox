import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { PriceListInput } from '../price-list.ts';
import { InvalidInputError, NotFoundError } from './data/errors.ts';
import { makeAccount, testDataLayer } from './data/test-fixtures.ts';
import { createFakeSeller } from './seller-fake.ts';
import { CannotSellError, createSelling, NoPrintSizesError, printSaleOf } from './selling.ts';

// The print price list (step 31): saving it whole, its rules, turning print orders on, what a
// client gallery is told, and that one photographer cannot see or change another's.

const env = testDataLayer();
afterAll(() => env.pool.end());

let selling: ReturnType<typeof createSelling>;
beforeEach(() => {
	selling = createSelling({
		data: env.data,
		gateway: createFakeSeller().gateway,
		origin: 'https://delightbox.test'
	});
});

const size = (w: number, h: number, pricePence: number | null, label = '') => ({
	label,
	unit: 'in' as const,
	widthTenths: w,
	heightTenths: h,
	pricePence
});

describe('price list', () => {
	it('starts empty with free postage', async () => {
		const a = await makeAccount(env, 'Price list empty');
		expect(await a.me.priceList.get()).toEqual({ postagePence: 0, products: [] });
	});

	it('saves the whole list in order, keeping IDs, and deletes what is left out', async () => {
		const a = await makeAccount(env, 'Price list save');
		const first = await a.me.priceList.replace({
			postagePence: 350,
			products: [
				{ name: 'Lustre print', sizes: [size(60, 40, 500), size(100, 80, 1500)] },
				{
					name: 'Canvas',
					sizes: [
						{ label: 'A3', unit: 'cm', widthTenths: 420, heightTenths: 297, pricePence: null }
					]
				}
			]
		});
		expect(first.postagePence).toBe(350);
		expect(first.products.map((p) => p.name)).toEqual(['Lustre print', 'Canvas']);
		expect(first.products[0].sizes.map((s) => [s.widthTenths, s.pricePence])).toEqual([
			[60, 500],
			[100, 1500]
		]);
		expect(first.products[1].sizes[0]).toMatchObject({
			label: 'A3',
			unit: 'cm',
			pricePence: null
		});

		const [lustre, canvas] = first.products;
		const [small, large] = lustre.sizes;
		// Reorder products and sizes, reprice one, drop one size, add one.
		const second = await a.me.priceList.replace({
			postagePence: 0,
			products: [
				{ id: canvas.id, name: 'Canvas', sizes: [{ ...canvas.sizes[0], pricePence: 4000 }] },
				{
					id: lustre.id,
					name: 'Lustre',
					sizes: [{ ...large, pricePence: 1800 }, size(70, 50, 800)]
				}
			]
		});
		expect(second.postagePence).toBe(0);
		expect(second.products.map((p) => p.id)).toEqual([canvas.id, lustre.id]);
		expect(second.products[1].name).toBe('Lustre');
		expect(second.products[1].sizes[0]).toMatchObject({ id: large.id, pricePence: 1800 });
		expect(second.products[1].sizes[1]).toMatchObject({ widthTenths: 70, pricePence: 800 });
		expect(second.products[1].sizes.map((s) => s.id)).not.toContain(small.id);
		expect(second.products[0].sizes[0]).toMatchObject({
			id: canvas.sizes[0].id,
			pricePence: 4000
		});

		// Leaving a product out deletes it and its sizes.
		const third = await a.me.priceList.replace({ postagePence: 0, products: [] });
		expect(third.products).toEqual([]);
	});

	it('refuses lists that break the rules, and changes nothing', async () => {
		const a = await makeAccount(env, 'Price list rules');
		const good = await a.me.priceList.replace({
			postagePence: 200,
			products: [{ name: 'Print', sizes: [size(60, 40, 400)] }]
		});
		const bad: PriceListInput[] = [
			{ postagePence: -1, products: [] },
			{ postagePence: 100_001, products: [] },
			{ postagePence: 1.5, products: [] },
			{ postagePence: 0, products: [{ name: ' ', sizes: [size(60, 40, 400)] }] },
			{ postagePence: 0, products: [{ name: 'No sizes', sizes: [] }] },
			{ postagePence: 0, products: [{ name: 'Cheap', sizes: [size(60, 40, 29)] }] },
			{ postagePence: 0, products: [{ name: 'Dear', sizes: [size(60, 40, 1_000_001)] }] },
			{ postagePence: 0, products: [{ name: 'Tiny', sizes: [size(4, 40, 400)] }] },
			{ postagePence: 0, products: [{ name: 'Huge', sizes: [size(60, 3001, 400)] }] },
			{ postagePence: 0, products: [{ name: 'Fraction', sizes: [size(60.5, 40, 400)] }] },
			{
				postagePence: 0,
				products: Array.from({ length: 21 }, (_, i) => ({
					name: `P${i}`,
					sizes: [size(60, 40, 400)]
				}))
			},
			{
				postagePence: 0,
				products: [{ name: 'Many', sizes: Array.from({ length: 31 }, () => size(60, 40, 400)) }]
			}
		];
		for (const list of bad)
			await expect(
				a.me.priceList.replace(list),
				JSON.stringify(list).slice(0, 80)
			).rejects.toBeInstanceOf(InvalidInputError);

		// The same product or size twice, or a size moved to another product.
		const product = good.products[0];
		const s = product.sizes[0];
		for (const list of [
			{
				postagePence: 0,
				products: [
					{ id: product.id, name: 'One', sizes: [size(60, 40, 400)] },
					{ id: product.id, name: 'Two', sizes: [size(60, 40, 400)] }
				]
			},
			{ postagePence: 0, products: [{ id: product.id, name: 'Twice', sizes: [s, s] }] },
			{ postagePence: 0, products: [{ name: 'Moved', sizes: [s] }] }
		])
			await expect(a.me.priceList.replace(list)).rejects.toBeInstanceOf(NotFoundError);
		expect(await a.me.priceList.get()).toEqual(good);
	});

	it("one photographer cannot see another's price list", async () => {
		const a = await makeAccount(env, 'Price list mine');
		const b = await makeAccount(env, 'Price list theirs');
		const list = await a.me.priceList.replace({
			postagePence: 300,
			products: [{ name: 'Alpha print', sizes: [size(60, 40, 400)] }]
		});
		expect(await b.me.priceList.get()).toEqual({ postagePence: 0, products: [] });
		// B saving an empty list deletes nothing of A's.
		await b.me.priceList.replace({ postagePence: 0, products: [] });
		expect(await a.me.priceList.get()).toEqual(list);
	});
});

describe('turning print orders on', () => {
	it('needs a priced size and nothing stopping the photographer selling', async () => {
		const a = await makeAccount(env, 'Prints switch');
		await expect(selling.assertCanSellPrints(a.id)).rejects.toBeInstanceOf(NoPrintSizesError);
		// Sizes without prices are not for sale.
		await a.me.priceList.replace({
			postagePence: 0,
			products: [{ name: 'Print', sizes: [size(60, 40, null)] }]
		});
		await expect(selling.assertCanSellPrints(a.id)).rejects.toMatchObject({
			code: 'no_print_sizes'
		});
		const list = await a.me.priceList.get();
		await a.me.priceList.replace({
			postagePence: 0,
			products: [
				{ ...list.products[0], sizes: [{ ...list.products[0].sizes[0], pricePence: 600 }] }
			]
		});
		// Online payment on and no Stripe account yet.
		await expect(selling.assertCanSellPrints(a.id)).rejects.toBeInstanceOf(CannotSellError);
		await a.me.selling.update({ onlinePayment: false, paymentInstructions: 'Bank transfer' });
		await expect(selling.assertCanSellPrints(a.id)).resolves.toBeUndefined();
	});
});

describe('client gallery prints', () => {
	it('shows only priced sizes, and only when print orders are on', async () => {
		const a = await makeAccount(env, 'Prints gallery');
		const list = await a.me.priceList.replace({
			postagePence: 450,
			products: [
				{ name: 'Lustre', sizes: [size(60, 40, 500), size(100, 80, null)] },
				{ name: 'Unpriced', sizes: [size(70, 50, null)] }
			]
		});
		let gallery = (await env.data.findGalleryByKey(a.urlKey))!;
		expect(printSaleOf(gallery, list, false)).toBeNull();

		await a.me.albums.update(a.albumId, { printOrdersEnabled: true });
		gallery = (await env.data.findGalleryByKey(a.urlKey))!;
		const lustre = list.products[0];
		// Online payment on with no Stripe account: sizes show, buying is closed.
		expect(printSaleOf(gallery, list, true)).toEqual({
			products: [
				{
					id: lustre.id,
					name: 'Lustre',
					sizes: [
						{
							id: lustre.sizes[0].id,
							label: '',
							unit: 'in',
							widthTenths: 60,
							heightTenths: 40,
							pricePence: 500
						}
					]
				}
			],
			postagePence: 450,
			open: false,
			online: true
		});

		await a.me.selling.update({ onlinePayment: false, paymentInstructions: 'Cash' });
		gallery = (await env.data.findGalleryByKey(a.urlKey))!;
		expect(printSaleOf(gallery, list, false)).toMatchObject({ open: true, online: false });

		// Nothing priced: no prints, even with print orders on.
		const none = await a.me.priceList.replace({ postagePence: 450, products: [] });
		expect(printSaleOf(gallery, none, false)).toBeNull();
	});
});

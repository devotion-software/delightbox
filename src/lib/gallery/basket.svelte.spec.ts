import { describe, expect, it, vi } from 'vitest';
import { Basket } from './basket.svelte.ts';

const prices = { photoPricePence: 300, albumPricePence: 2000 };

function memory() {
	const m = new Map<string, string>();
	return {
		getItem: (k: string) => m.get(k) ?? null,
		setItem: (k: string, v: string) => void m.set(k, v),
		removeItem: (k: string) => void m.delete(k),
		m
	};
}

describe('Basket', () => {
	it('keeps photos in this browser, one basket per gallery', () => {
		const store = memory();
		const b = new Basket('abcd1234', prices, { store });
		b.toggle('a');
		b.toggle('b');
		expect(b.count).toBe(2);
		const again = new Basket('abcd1234', prices);
		again.load(store);
		expect([...again.photoIds]).toEqual(['a', 'b']);
		const other = new Basket('zzzz9999', prices);
		other.load(store);
		expect(other.count).toBe(0);
		b.toggle('a');
		b.toggle('b');
		expect(store.m.size).toBe(0);
	});

	it('prices single photos in album order, and the whole album instead of them', () => {
		const b = new Basket('abcd1234', prices, { store: memory() });
		b.addAll(['c', 'a']);
		expect(b.quote(['a', 'b', 'c'])).toMatchObject({
			lines: [
				{ kind: 'photo', photoId: 'a', pence: 300 },
				{ kind: 'photo', photoId: 'c', pence: 300 }
			],
			totalPence: 600,
			albumCheaper: false
		});
		b.setWholeAlbum(true);
		expect(b.count).toBe(1);
		expect(b.has('b')).toBe(true);
		expect(b.quote(['a', 'b', 'c'])).toMatchObject({
			lines: [{ kind: 'album' }],
			totalPence: 2000
		});
		// Back to single photos: the ones chosen before are still there.
		b.setWholeAlbum(false);
		expect(b.quote(['a', 'b', 'c']).totalPence).toBe(600);
	});

	it('says when the whole album costs no more than the photos chosen', () => {
		const b = new Basket('abcd1234', prices, { store: memory() });
		const ids = Array.from({ length: 7 }, (_, i) => `p${i}`);
		b.addAll(ids);
		expect(b.quote(ids)).toMatchObject({ totalPence: 2100, albumCheaper: true });
	});

	it('has no whole-album choice when the album has no album price', () => {
		const b = new Basket(
			'abcd1234',
			{ photoPricePence: 300, albumPricePence: null },
			{ store: memory() }
		);
		b.setWholeAlbum(true);
		expect(b.wholeAlbum).toBe(false);
	});

	it('ignores a damaged saved basket', () => {
		const store = memory();
		store.setItem('basket_abcd1234', '{not json');
		const b = new Basket('abcd1234', prices);
		b.load(store);
		expect(b.count).toBe(0);
	});

	it('takes out photos the server says are gone', async () => {
		const fetch = vi.fn(() =>
			Promise.resolve(
				Response.json({
					lines: [{ kind: 'photo', photoId: 'a', pence: 300 }],
					totalPence: 300,
					missing: ['gone'],
					albumUnavailable: false,
					albumCheaper: false,
					open: true
				})
			)
		);
		const b = new Basket('abcd1234', prices, {
			store: memory(),
			fetch: fetch as unknown as typeof globalThis.fetch
		});
		b.addAll(['a', 'gone']);
		const quote = await b.refresh();
		expect(quote?.totalPence).toBe(300);
		expect([...b.photoIds]).toEqual(['a']);
		expect(b.message).toMatch(/no longer in this gallery/);
		const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe('/api/v1/galleries/abcd1234/basket/quote');
		expect(JSON.parse(init.body as string)).toEqual({ photoIds: ['a', 'gone'], wholeAlbum: false });
	});

	// Prints (step 32).
	const printPrices = {
		postagePence: 300,
		products: [
			{
				id: 'p1',
				name: 'Print',
				sizes: [
					{
						id: 's1',
						label: '',
						unit: 'in' as const,
						widthTenths: 60,
						heightTenths: 40,
						pricePence: 500
					}
				]
			}
		]
	};
	const photo = { id: 'a', width: 3000, height: 2000 };
	const crop = { x: 0, y: 0, w: 1, h: 1 };

	it('keeps print lines with downloads, and reads baskets saved before prints', () => {
		const store = memory();
		store.setItem('basket_abcd1234', JSON.stringify({ photoIds: ['a'], wholeAlbum: false }));
		const b = new Basket('abcd1234', prices, { printPrices });
		b.load(store);
		expect([...b.photoIds]).toEqual(['a']);
		expect(b.prints).toEqual([]);

		const line = b.addPrint({ photoId: 'a', sizeId: 's1', quantity: 2, crop })!;
		expect(line.id).toBeTruthy();
		expect(b.count).toBe(2);
		b.updatePrint(line.id, { quantity: 3 });
		expect(b.printQuote([photo])).toMatchObject({ totalPence: 1800, postagePence: 300 });

		const again = new Basket('abcd1234', prices, { printPrices });
		again.load(store);
		expect(again.prints).toEqual([{ ...line, quantity: 3 }]);
		again.removePrint(line.id);
		expect(again.count).toBe(1);
		again.clear();
		expect(store.m.size).toBe(0);
	});

	it('drops damaged print lines, and prints from a gallery without them', () => {
		const store = memory();
		store.setItem(
			'basket_abcd1234',
			JSON.stringify({
				photoIds: [],
				wholeAlbum: false,
				prints: [
					{ id: 'ok', photoId: 'a', sizeId: 's1', quantity: 1, crop },
					{ id: 'bad', photoId: 'a', sizeId: 's1', quantity: 0, crop },
					{ id: 'worse', photoId: 'a' }
				]
			})
		);
		const b = new Basket('abcd1234', null, { printPrices });
		b.load(store);
		expect(b.prints.map((l) => l.id)).toEqual(['ok']);
		const off = new Basket('abcd1234', prices);
		off.load(store);
		expect(off.prints).toEqual([]);
		expect(off.printQuote([photo])).toBeNull();
	});

	it('holds at most 50 print lines', () => {
		const b = new Basket('abcd1234', null, { store: memory(), printPrices });
		for (let i = 0; i < 50; i++)
			expect(b.addPrint({ photoId: 'a', sizeId: 's1', quantity: 1, crop })).not.toBeNull();
		expect(b.printsFull).toBe(true);
		expect(b.addPrint({ photoId: 'a', sizeId: 's1', quantity: 1, crop })).toBeNull();
	});

	it('sends prints for a quote and takes out the ones the server drops', async () => {
		const fetch = vi.fn(() =>
			Promise.resolve(
				Response.json({
					lines: [],
					totalPence: 0,
					missing: [],
					albumUnavailable: false,
					albumCheaper: false,
					open: true,
					prints: {
						lines: [],
						postagePence: 0,
						totalPence: 0,
						dropped: [{ id: 'x', reason: 'size' }]
					},
					grandTotalPence: 0
				})
			)
		);
		const b = new Basket('abcd1234', null, {
			store: memory(),
			printPrices,
			fetch: fetch as unknown as typeof globalThis.fetch
		});
		const line = b.addPrint({ photoId: 'a', sizeId: 's1', quantity: 1, crop })!;
		b.prints[0] = { ...line, id: 'x' };
		await b.refresh();
		expect(b.prints).toEqual([]);
		expect(b.message).toMatch(/print in your basket is no longer offered/);
		const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
		expect((JSON.parse(init.body as string) as { prints: unknown[] }).prints).toHaveLength(1);
	});
});

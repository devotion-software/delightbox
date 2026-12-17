import { mkdirSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
	apiToken,
	checkOnPhone,
	createAccount,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { makePhoto } from './photos.ts';
import { client, sendAll } from './upload-api.ts';

// Print orders, step 31: the price list (Account → Price list and its API), turning print
// orders on in the editor, and what the gallery is told. Every new screen is checked on a
// phone; screenshots go to test-results/prints/.

const SHOTS = 'test-results/prints';
mkdirSync(SHOTS, { recursive: true });
const PHONE = { width: 360, height: 740 };
const checkPhone = (page: Page, name: string) => checkOnPhone(page, `${SHOTS}/phone-${name}.png`);

test.beforeEach(() => resetRateLimits());

/** A published album of one photo, selling with online payment off. */
async function album(page: Page, request: APIRequestContext, studio: string) {
	const account = await createAccount(studio);
	const api = client(request, await apiToken(account.email));
	const res = await api.post('/albums', { title: 'Wren & Ash' });
	const albumId = ((await res.json()) as { album: { id: string } }).album.id;
	const photo = await makePhoto(page, 'PR_1.jpg', { width: 1200, height: 800, gps: false });
	const up = await sendAll(api, albumId, photo, photo, { width: 1200, height: 800 });
	await api.post(`/albums/${albumId}/uploads/${up.photoId}/complete`);
	const published = await api.post(`/albums/${albumId}/publish`);
	const { galleryPath } = (await published.json()) as { galleryPath: string };
	await api.patch('/me/selling', {
		onlinePayment: false,
		paymentInstructions: 'Bank transfer to 12-34-56 12345678, with your order number.'
	});
	return { ...account, api, albumId, key: galleryPath.slice(-8) };
}

test('a photographer sets up their price list and turns print orders on, on a phone', async ({
	page,
	request
}) => {
	const a = await album(page, request, 'Phone Prints');
	await page.setViewportSize(PHONE);
	await signInWithCode(page, a.email);

	// Nothing priced yet: print orders cannot be turned on, here or through the API.
	await page.goto(`/albums/${a.albumId}/design?step=actions`);
	await expect(
		page.getByRole('group', { name: 'Print orders' }).getByRole('radio', { name: 'On' })
	).toBeDisabled();
	await expect(page.getByRole('link', { name: 'Price list' })).toBeVisible();
	await checkPhone(page, 'editor-prints-blocked');
	const refused = await a.api.patch(`/albums/${a.albumId}`, { printOrdersEnabled: true });
	expect(refused.status()).toBe(409);
	expect(((await refused.json()) as { error: string }).error).toBe('no_print_sizes');

	// The empty price list, from the Account menu.
	await page.getByRole('link', { name: 'Price list' }).click();
	await expect(page.getByRole('heading', { name: 'Price list', level: 1 })).toBeVisible();
	await expect(page.getByText('No prints yet.')).toBeVisible();
	await checkPhone(page, 'price-list-empty');

	// Common sizes to start from, unpriced.
	await page.getByRole('button', { name: 'Start with common sizes' }).click();
	await expect(page.getByLabel('Product', { exact: true })).toHaveValue('Print');
	const prices = page.getByLabel('Price (£)');
	await expect(prices).toHaveCount(4);
	await expect(page.getByText('Unsaved changes')).toBeVisible();
	await checkPhone(page, 'price-list-starter');

	// Problems show beside their fields, and nothing is saved.
	await prices.nth(0).fill('cheap');
	await prices.nth(1).fill('0.20');
	await page.getByLabel('Width').nth(2).fill('');
	await page.getByRole('button', { name: 'Save price list' }).click();
	await expect(page.getByText('Some fields need changing')).toBeVisible();
	await expect(page.getByText('Enter the price in pounds, such as 12 or 12.50')).toBeVisible();
	await expect(page.getByText('Prices are from 30p to £10,000')).toBeVisible();
	await expect(page.getByText('Enter the size as numbers')).toBeVisible();
	await expect(prices.nth(0)).toHaveAttribute('aria-invalid', 'true');
	await checkPhone(page, 'price-list-errors');

	// Fixed and saved; A4 left unpriced, so not for sale.
	await prices.nth(0).fill('5');
	await prices.nth(1).fill('7.50');
	await page.getByLabel('Width').nth(2).fill('10');
	await prices.nth(2).fill('18');
	await page.getByLabel('Per order (£)').fill('3.50');
	await page.getByRole('button', { name: 'Save price list' }).click();
	await expect(page.getByText('Saved.')).toBeVisible();
	await expect(page.getByText('Unsaved changes')).toBeHidden();

	// A second product, moved above the first.
	await page.getByRole('button', { name: 'Add a product' }).click();
	await page.getByLabel('Product', { exact: true }).nth(1).fill('Canvas');
	await page.getByLabel('Width').nth(4).fill('20');
	await page.getByLabel('Height').nth(4).fill('16');
	await page.getByLabel('Price (£)').nth(4).fill('95');
	await page.getByRole('button', { name: 'Move Canvas up' }).click();
	await page.getByRole('button', { name: 'Save price list' }).click();
	await expect(page.getByText('Saved.')).toBeVisible();

	await page.reload();
	await expect(page.getByLabel('Product', { exact: true }).nth(0)).toHaveValue('Canvas');
	await expect(page.getByLabel('Product', { exact: true }).nth(1)).toHaveValue('Print');
	await expect(page.getByLabel('Per order (£)')).toHaveValue('3.50');
	await checkPhone(page, 'price-list');
	const saved = (await (await a.api.get('/me/price-list')).json()) as {
		priceList: {
			postagePence: number;
			products: { name: string; sizes: { widthTenths: number; pricePence: number | null }[] }[];
		};
	};
	expect(saved.priceList.postagePence).toBe(350);
	expect(
		saved.priceList.products.map((p) => [p.name, p.sizes.map((s) => [s.widthTenths, s.pricePence])])
	).toEqual([
		['Canvas', [[200, 9500]]],
		[
			'Print',
			[
				[60, 500],
				[70, 750],
				[100, 1800],
				[297, null]
			]
		]
	]);

	// The dark theme.
	await page.getByRole('button', { name: 'Dark theme' }).click();
	await expect(page.getByRole('button', { name: 'Light theme' })).toBeVisible();
	await checkPhone(page, 'price-list-dark');
	await page.getByRole('button', { name: 'Light theme' }).click();

	// Now print orders can be turned on, and the gallery lists the priced sizes only.
	await page.goto(`/albums/${a.albumId}/design?step=actions`);
	const on = page.getByRole('group', { name: 'Print orders' }).getByRole('radio', { name: 'On' });
	await expect(on).toBeEnabled();
	await on.check();
	await expect(page.getByText('Saved', { exact: true })).toBeVisible();
	await checkPhone(page, 'editor-prints-on');
	const gallery = (await (await request.get(`/api/v1/galleries/${a.key}`)).json()) as {
		prints: {
			postagePence: number;
			open: boolean;
			online: boolean;
			products: { name: string; sizes: { widthTenths: number }[] }[];
		} | null;
	};
	expect(gallery.prints).toMatchObject({ postagePence: 350, open: true, online: false });
	expect(gallery.prints!.products.map((p) => [p.name, p.sizes.map((s) => s.widthTenths)])).toEqual([
		['Canvas', [200]],
		['Print', [60, 70, 100]]
	]);
});

test("the price list API refuses another photographer's sizes", async ({ page, request }) => {
	const a = await album(page, request, 'Prints Owner');
	const b = await album(page, request, 'Prints Other');
	const saved = await a.api.put('/me/price-list', {
		postagePence: 0,
		products: [
			{
				name: 'Print',
				sizes: [{ label: '', unit: 'in', widthTenths: 60, heightTenths: 40, pricePence: 500 }]
			}
		]
	});
	expect(saved.status()).toBe(200);
	const { priceList } = (await saved.json()) as {
		priceList: { products: { id: string; sizes: { id: string }[] }[] };
	};
	const taken = await b.api.put('/me/price-list', {
		postagePence: 0,
		products: [
			{
				id: priceList.products[0].id,
				name: 'Mine now',
				sizes: [
					{
						id: priceList.products[0].sizes[0].id,
						label: '',
						unit: 'in',
						widthTenths: 60,
						heightTenths: 40,
						pricePence: 100
					}
				]
			}
		]
	});
	expect(taken.status()).toBe(404);
	const bad = await a.api.put('/me/price-list', { postagePence: 0, products: [{ name: 'x' }] });
	expect(bad.status()).toBe(400);
	const still = (await (await a.api.get('/me/price-list')).json()) as {
		priceList: { products: { name: string; sizes: { pricePence: number }[] }[] };
	};
	expect(still.priceList.products).toMatchObject([{ name: 'Print', sizes: [{ pricePence: 500 }] }]);
});

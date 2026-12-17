import { mkdirSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
	apiToken,
	checkOnPhone,
	createAccount,
	expectAccessible,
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
	return { ...account, api, albumId, key: galleryPath.slice(-8), path: galleryPath };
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

// Step 32: choosing prints in the gallery.

/** An album selling prints (two products) with postage, paid their own way. */
async function printingAlbum(page: Page, request: APIRequestContext, studio: string) {
	const a = await album(page, request, studio);
	const size = (w: number, h: number, pricePence: number) => ({
		label: '',
		unit: 'in',
		widthTenths: w,
		heightTenths: h,
		pricePence
	});
	const res = await a.api.put('/me/price-list', {
		postagePence: 350,
		products: [
			{ name: 'Lustre', sizes: [size(60, 40, 500), size(100, 80, 1800)] },
			{ name: 'Canvas', sizes: [size(200, 160, 9500)] }
		]
	});
	const { priceList } = (await res.json()) as {
		priceList: { products: { sizes: { id: string }[] }[] };
	};
	expect((await a.api.patch(`/albums/${a.albumId}`, { printOrdersEnabled: true })).status()).toBe(
		200
	);
	const photos = (await (await request.get(`/api/v1/galleries/${a.key}/photos`)).json()) as {
		photos: { id: string }[];
	};
	return {
		...a,
		photoId: photos.photos[0].id,
		sixByFour: priceList.products[0].sizes[0].id,
		tenByEight: priceList.products[0].sizes[1].id
	};
}

test('the basket quote prices prints with postage, and drops what no longer fits', async ({
	page,
	request
}) => {
	const a = await printingAlbum(page, request, 'Print Quote');
	const quote = (prints: object[]) =>
		request.post(`/api/v1/galleries/${a.key}/basket/quote`, { data: { prints } });
	// The photo is 3:2, so the whole photo is exactly a 6 × 4 crop.
	const whole = { x: 0, y: 0, w: 1, h: 1 };
	const ok = await quote([
		{ id: 'l1', photoId: a.photoId, sizeId: a.sixByFour, quantity: 2, crop: whole }
	]);
	expect(ok.status()).toBe(200);
	expect(await ok.json()).toMatchObject({
		lines: [],
		totalPence: 0,
		open: true,
		prints: {
			lines: [{ id: 'l1', productName: 'Lustre', unitPence: 500, pence: 1000 }],
			postagePence: 350,
			totalPence: 1350,
			dropped: []
		},
		grandTotalPence: 1350
	});

	const dropped = await quote([
		{ id: 'shape', photoId: a.photoId, sizeId: a.tenByEight, quantity: 1, crop: whole },
		{ id: 'size', photoId: a.photoId, sizeId: 'z'.repeat(25), quantity: 1, crop: whole },
		{ id: 'photo', photoId: 'y'.repeat(25), sizeId: a.sixByFour, quantity: 1, crop: whole }
	]);
	expect(await dropped.json()).toMatchObject({
		prints: {
			lines: [],
			postagePence: 0,
			dropped: [
				{ id: 'shape', reason: 'crop' },
				{ id: 'size', reason: 'size' },
				{ id: 'photo', reason: 'photo' }
			]
		},
		grandTotalPence: 0
	});
	const tooMany = await quote([
		{ id: 'l1', photoId: a.photoId, sizeId: a.sixByFour, quantity: 21, crop: whole }
	]);
	expect(tooMany.status()).toBe(400);

	// A locked gallery prices nothing for a visitor who has not unlocked it.
	await a.api.put(`/albums/${a.albumId}/access`, { mode: 'pin' });
	expect((await quote([])).status()).toBe(401);
	await a.api.put(`/albums/${a.albumId}/access`, { mode: 'share_link' });

	// Prints off, downloads free: nothing for sale.
	await a.api.patch(`/albums/${a.albumId}`, { printOrdersEnabled: false });
	const off = await quote([]);
	expect(off.status()).toBe(409);
	expect(await off.json()).toMatchObject({ error: 'not_for_sale' });
});

test('a client chooses prints and crops on a phone, and the basket keeps them', async ({
	page,
	request,
	browser
}) => {
	const a = await printingAlbum(page, request, 'Phone Print Client');
	// Paid downloads as well, to see both in one basket.
	await a.api.patch(`/albums/${a.albumId}`, { downloadMode: 'paid', photoPricePence: 300 });
	const context = await browser.newContext({ viewport: PHONE });
	const c = await context.newPage();
	await c.goto(a.path);
	await expect(c.getByRole('button', { name: 'Basket (0)' })).toBeVisible();

	// "Order prints" opens the first photo's print panel.
	await c.getByRole('button', { name: 'Order prints' }).click();
	const panel = c.getByRole('dialog', { name: 'Order a print' });
	await expect(panel).toBeVisible();
	await expect(panel.getByRole('radio', { name: 'Canvas' })).toBeVisible();
	await expect(panel.getByRole('radio', { name: '6 × 4 in · £5.00' })).toBeChecked();
	await checkPhone(c, 'print-panel');

	// Keyboard: zoom in and move. The frame shrinks and moves right.
	const stage = panel.getByRole('application', { name: /Crop of/ });
	const frame = stage.locator('.frame');
	const widthOf = async () => Number.parseFloat(await frame.evaluate((el) => el.style.width));
	const leftOf = async () => Number.parseFloat(await frame.evaluate((el) => el.style.left));
	expect(await widthOf()).toBeCloseTo(100);
	await stage.focus();
	await c.keyboard.press('+');
	await c.keyboard.press('+');
	const zoomedWidth = await widthOf();
	expect(zoomedWidth).toBeLessThan(90);
	const left = await leftOf();
	await c.keyboard.press('ArrowRight');
	expect(await leftOf()).toBeGreaterThan(left);

	// Touch: a two-finger pinch outwards zooms in further.
	await stage.evaluate((el) => {
		const r = el.getBoundingClientRect();
		const y = r.top + r.height / 2;
		const fire = (type: string, id: number, x: number) =>
			el.dispatchEvent(
				new PointerEvent(type, {
					pointerId: id,
					pointerType: 'touch',
					clientX: x,
					clientY: y,
					bubbles: true
				})
			);
		fire('pointerdown', 11, r.left + r.width * 0.4);
		fire('pointerdown', 12, r.left + r.width * 0.6);
		fire('pointermove', 12, r.left + r.width * 0.8);
		fire('pointerup', 11, 0);
		fire('pointerup', 12, 0);
	});
	expect(await widthOf()).toBeLessThan(zoomedWidth * 0.75);

	// Zoomed this far, the 1200-pixel photo warns it may print soft.
	await expect(panel.getByText('This photo may look soft at this size.')).toBeVisible();
	await checkPhone(c, 'print-soft');
	await panel.getByRole('button', { name: 'Zoom out' }).click();
	await panel.getByRole('button', { name: 'Zoom out' }).click();
	await panel.getByRole('button', { name: 'Zoom out' }).click();

	// Turned to portrait, two copies.
	await panel.getByRole('button', { name: 'Make portrait' }).click();
	await expect(panel.getByRole('button', { name: 'Make landscape' })).toBeVisible();
	await panel.getByRole('button', { name: 'One more' }).click();
	await expect(panel.getByLabel('Quantity')).toHaveValue('2');
	await checkPhone(c, 'print-portrait');
	await panel.getByRole('button', { name: 'Add to basket · £10.00' }).click();
	await expect(panel).toBeHidden();
	const viewer = c.getByRole('dialog', { name: 'PR_1.jpg' });
	await expect(viewer.getByText('Added to your basket: 2 × 6 × 4 in.')).toBeVisible();

	// The download too, then the basket.
	await viewer.getByRole('button', { name: /Add to basket · £3.00/ }).click();
	await viewer.getByRole('button', { name: 'Close' }).click();
	await c.getByRole('button', { name: 'Basket (2)' }).click();
	const basket = c.getByRole('dialog', { name: 'Your basket' });
	await expect(basket.getByRole('heading', { name: 'Downloads' })).toBeVisible();
	await expect(basket.getByRole('heading', { name: 'Prints' })).toBeVisible();
	await expect(basket.getByText('Lustre, 6 × 4 in')).toBeVisible();
	await expect(basket.getByText('£3.50')).toBeVisible();
	// £3 download, 2 × £5 prints, £3.50 postage.
	await expect(basket.getByText('£16.50')).toBeVisible();
	await expect(basket.getByRole('button', { name: 'Check out' })).toBeVisible();
	await checkPhone(c, 'basket-mixed');

	// Changing the print: a bigger size.
	await basket.getByRole('button', { name: /^Change/ }).click();
	const change = c.getByRole('dialog', { name: 'Change print' });
	await expect(change.getByLabel('Quantity')).toHaveValue('2');
	await change.getByRole('radio', { name: '10 × 8 in · £18.00' }).check();
	await change.getByRole('button', { name: 'Save · £36.00' }).click();
	await expect(basket.getByText('Lustre, 10 × 8 in')).toBeVisible();
	await expect(basket.getByText('£42.50')).toBeVisible();

	// Kept in this browser.
	await c.reload();
	await expect(c.getByRole('button', { name: 'Basket (2)' })).toBeVisible();
	await c.getByRole('button', { name: 'Basket (2)' }).click();
	await expect(basket.getByText('Lustre, 10 × 8 in')).toBeVisible();

	// Removing the print leaves the download.
	await basket.getByRole('button', { name: /^Remove 10 × 8 in print/ }).click();
	await expect(basket.getByRole('heading', { name: 'Prints' })).toBeHidden();
	await expect(basket.getByRole('button', { name: 'Check out' })).toBeVisible();
	await basket.getByRole('button', { name: /^Remove PR_1/ }).click();

	// Prints only: the basket says how to start.
	await expect(
		basket.getByText('Open a photo and choose Add to basket or Order a print.')
	).toBeVisible();
	await checkPhone(c, 'basket-empty');
	await context.close();
});

// Step 33: checkout with prints.

test('a client orders prints on a phone, paying their own way, through to paid', async ({
	page,
	request,
	browser
}) => {
	const a = await printingAlbum(page, request, 'Phone Print Order');
	const context = await browser.newContext({ viewport: PHONE });
	const c = await context.newPage();
	await c.goto(a.path);

	// One 6 × 4 print, checked out with a delivery address.
	await c.getByRole('button', { name: 'Order prints' }).click();
	const panel = c.getByRole('dialog', { name: 'Order a print' });
	await panel.getByRole('button', { name: 'Add to basket · £5.00' }).click();
	await c.getByRole('dialog', { name: 'PR_1.jpg' }).getByRole('button', { name: 'Close' }).click();
	await c.getByRole('button', { name: 'Basket (1)' }).click();
	const basket = c.getByRole('dialog', { name: 'Your basket' });
	await expect(basket.getByText('£8.50')).toBeVisible();
	await basket.getByRole('button', { name: 'Check out' }).click();
	await basket.getByLabel('Email').fill('bea@example.test');
	await basket.getByLabel('Name', { exact: true }).fill('Bea Buyer');
	const address = basket.getByRole('group', { name: 'Post your prints to' });
	// The recipient follows the buyer's name until changed.
	await expect(address.getByLabel("Recipient's name")).toHaveValue('Bea Buyer');
	await address.getByLabel('Address line 1').fill('1 High Street');
	await address.getByLabel('Town or city').fill('Leeds');
	await address.getByLabel('Postcode').fill('90210');
	await checkPhone(c, 'checkout-address');
	await basket.getByRole('button', { name: 'Place order' }).click();
	await expect(basket.getByText('Enter a UK postcode, such as SW1A 1AA')).toBeVisible();
	await expect(address.getByLabel('Postcode')).toHaveAttribute('aria-invalid', 'true');
	await address.getByLabel('Postcode').fill('ls1 1aa');
	await basket.getByRole('button', { name: 'Place order' }).click();

	// The order page: how to pay, the print with its crop, postage and the address.
	await expect(c).toHaveURL(/\/orders\/[A-Za-z0-9_-]{20,}$/);
	const token = c.url().split('/').pop()!;
	await expect(c.getByRole('heading', { name: 'How to pay Phone Print Order' })).toBeVisible();
	await expect(c.getByText('will post your prints once they have your payment')).toBeVisible();
	const prints = c.getByRole('region', { name: 'Your prints' });
	await expect(prints.getByText('Lustre, 6 × 4 in')).toBeVisible();
	await expect(prints.locator('.crop-thumb img')).toBeVisible();
	await expect(prints.getByText('LS1 1AA')).toBeVisible();
	await expect(c.getByText('UK postage')).toBeVisible();
	await expect(c.getByRole('region', { name: 'Your photos' })).toBeHidden();
	await expectAccessible(c);
	await checkPhone(c, 'order-awaiting');

	// The photographer sees the print and where to post it, and marks it paid.
	await signInWithCode(page, a.email);
	await page.setViewportSize(PHONE);
	await page.goto('/orders');
	await page.getByRole('button', { name: /Bea Buyer/ }).click();
	const detail = page.getByRole('dialog', { name: /^Order #/ });
	await expect(detail.getByText('1 × Lustre, 6 × 4 in: PR_1.jpg')).toBeVisible();
	await expect(detail.getByText('1 High Street')).toBeVisible();
	await expect(detail.getByText('£8.50')).toBeVisible();
	await checkPhone(page, 'orders-print-detail');
	await detail.getByRole('button', { name: 'Mark paid' }).click();
	await expect(detail.getByText('Paid', { exact: true })).toBeVisible();

	// Paid, not sent: the buyer is told it will be posted, with no downloads.
	const order = (await (await request.get(`/api/v1/orders/${token}`)).json()) as {
		order: { status: string; downloads: unknown; shipping: { postcode: string } };
	};
	expect(order.order).toMatchObject({ status: 'paid', downloads: null });
	expect(order.order.shipping.postcode).toBe('LS1 1AA');
	await c.reload();
	await expect(c.getByText('Phone Print Order will post your prints.')).toBeVisible();
	await expect(c.getByRole('region', { name: 'Your photos' })).toBeHidden();
	await checkPhone(c, 'order-paid');
	await context.close();
});

test('placing an order re-prices prints and refuses ones no longer offered', async ({
	page,
	request
}) => {
	const a = await printingAlbum(page, request, 'Print Placing API');
	const line = {
		id: 'l1',
		photoId: a.photoId,
		sizeId: a.sixByFour,
		quantity: 2,
		crop: { x: 0, y: 0, w: 1, h: 1 }
	};
	const shipping = { name: 'Bea', line1: '1 High St', city: 'Leeds', postcode: 'LS1 1AA' };
	const place = (body: object) =>
		request.post(`/api/v1/galleries/${a.key}/orders`, {
			data: { email: 'bea@example.test', name: 'Bea', ...body }
		});
	// No address: 400 on the shipping fields.
	const noAddress = await place({ prints: [line] });
	expect(noAddress.status()).toBe(400);
	expect(((await noAddress.json()) as { issues: { path: string[] }[] }).issues[0].path[0]).toBe(
		'shipping'
	);
	// Too many copies: refused before pricing.
	expect((await place({ prints: [{ ...line, quantity: 21 }], shipping })).status()).toBe(400);
	// Placed: 2 × £5 + £3.50.
	const placed = await place({ prints: [line], shipping });
	expect(placed.status()).toBe(201);
	const { token } = (await placed.json()) as { token: string };
	const { order } = (await (await request.get(`/api/v1/orders/${token}`)).json()) as {
		order: { totalPence: number; postagePence: number; prints: { quantity: number }[] };
	};
	expect(order).toMatchObject({ totalPence: 1350, postagePence: 350, prints: [{ quantity: 2 }] });
	// The photographer's API has the print and the address.
	const mine = (await (await a.api.get('/me/orders')).json()) as {
		orders: { prints: unknown[]; shipping: { city: string }; printCopies: number }[];
	};
	expect(mine.orders[0]).toMatchObject({ printCopies: 2, shipping: { city: 'Leeds' } });

	// The size withdrawn from sale: refused, nothing placed.
	const list = (await (await a.api.get('/me/price-list')).json()) as {
		priceList: { postagePence: number; products: { sizes: { pricePence: number | null }[] }[] };
	};
	list.priceList.products[0].sizes[0].pricePence = null;
	expect((await a.api.put('/me/price-list', list.priceList)).status()).toBe(200);
	const refused = await place({ prints: [line], shipping });
	expect(refused.status()).toBe(400);
	expect(((await refused.json()) as { issues: { path: string[] }[] }).issues[0].path).toEqual([
		'prints'
	]);
});

// Step 34: fulfilment.

test('a photographer posts prints on a phone: files, Start, Mark sent with tracking', async ({
	page,
	request,
	browser
}) => {
	const a = await printingAlbum(page, request, 'Phone Print Fulfil');
	const placed = await request.post(`/api/v1/galleries/${a.key}/orders`, {
		data: {
			email: 'bea@example.test',
			name: 'Bea Buyer',
			prints: [
				{
					id: 'l1',
					photoId: a.photoId,
					sizeId: a.tenByEight,
					quantity: 2,
					crop: { x: 1 / 12, y: 0, w: 5 / 6, h: 1 }
				}
			],
			shipping: { name: 'Bea Buyer', line1: '1 High St', city: 'Leeds', postcode: 'LS1 1AA' }
		}
	});
	expect(placed.status()).toBe(201);
	const { token, number } = (await placed.json()) as { token: string; number: number };
	const [mine] = ((await (await a.api.get('/me/orders')).json()) as { orders: { id: string }[] })
		.orders;
	expect((await a.api.post(`/me/orders/${mine.id}/mark-paid`)).status()).toBe(200);

	// Another photographer can do none of it.
	const other = await album(page, request, 'Phone Print Other');
	for (const res of [
		await other.api.get(`/me/orders/${mine.id}/print-files`),
		await other.api.post(`/me/orders/${mine.id}/start`),
		await other.api.post(`/me/orders/${mine.id}/send`, {})
	])
		expect(res.status()).toBe(404);

	// The print files: the sheet and one crop, 1000 × 800 from the 1200 × 800 photo.
	const zip = await a.api.get(`/me/orders/${mine.id}/print-files`);
	expect(zip.status()).toBe(200);
	expect(zip.headers()['content-disposition']).toContain(`order-${number}-prints.zip`);
	const body = await zip.body();
	expect(body.subarray(0, 4)).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
	expect(body.includes(Buffer.from('order.txt'))).toBe(true);
	expect(body.includes(Buffer.from('Crop: 1000 × 800 px from 100, 0 of 1200 × 800'))).toBe(true);

	// On a phone: the board's Start, then the detail with previews and Mark sent.
	await signInWithCode(page, a.email);
	await page.setViewportSize(PHONE);
	await page.goto('/orders');
	await page
		.getByRole('region', { name: 'Paid · 1' })
		.getByRole('button', { name: `Start #${number}` })
		.click();
	await expect(page.getByRole('region', { name: 'In progress · 1' })).toBeVisible();
	await page
		.getByRole('region', { name: 'In progress · 1' })
		.getByRole('button', { name: `Mark sent #${number}` })
		.click();
	const detail = page.getByRole('dialog', { name: `Order #${number}` });
	await expect(detail.getByRole('link', { name: 'Download print files' })).toBeVisible();
	await expect(detail.locator('.crop-thumb img')).toBeVisible();
	const field = detail.getByLabel('Tracking number or link (optional)');
	await field.fill('http://track.example/AB1');
	await detail.getByRole('button', { name: 'Mark sent' }).click();
	await expect(detail.getByText('A tracking link must start with https://')).toBeVisible();
	await field.fill('https://track.example/AB1');
	await checkPhone(page, 'orders-mark-sent');
	await detail.getByRole('button', { name: 'Mark sent' }).click();
	await expect(detail.getByRole('status')).toContainText('is sent');
	await expect(detail.getByRole('link', { name: 'https://track.example/AB1' })).toBeVisible();
	await expectAccessible(page);

	// Corrected to a plain number, without emailing again.
	await detail.getByRole('button', { name: 'Change tracking' }).click();
	await field.fill('AB123456789GB');
	await detail.getByRole('button', { name: 'Save tracking' }).click();
	await expect(detail.getByText('Tracking: AB123456789GB')).toBeVisible();

	// The buyer sees it posted, with the tracking.
	const context = await browser.newContext({ viewport: PHONE });
	const c = await context.newPage();
	await c.goto(`/orders/${token}`);
	await expect(c.getByText('Posted', { exact: true })).toBeVisible();
	await expect(c.getByText(/Phone Print Fulfil posted your prints on/)).toBeVisible();
	await expect(c.getByText('Tracking: AB123456789GB')).toBeVisible();
	await checkPhone(c, 'order-posted');
	await context.close();
});

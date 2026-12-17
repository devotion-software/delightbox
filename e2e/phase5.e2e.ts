import { mkdirSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { E2E } from './env.ts';
import {
	apiToken,
	checkOnPhone,
	createAccount,
	query,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { makePhoto } from './photos.ts';
import { client, sendAll } from './upload-api.ts';

// Phase 5 checks (docs/PHASES.md, step 35): the print screens and states not already opened
// on a phone in e2e/prints.e2e.ts (price list, editor, print panel, mixed basket, checkout
// with an address, order awaiting payment, paid and posted, Mark sent), each with no sideways
// scrolling, no accessibility failures and no control under 24 × 24 pixels. Screenshots go
// to test-results/phase5/.

const SHOTS = 'test-results/phase5';
mkdirSync(SHOTS, { recursive: true });
const PHONE = { width: 360, height: 740 };
const checkPhone = (page: Page, name: string) => checkOnPhone(page, `${SHOTS}/phone-${name}.png`);

test.beforeEach(() => resetRateLimits());

/** A published album of two photos selling prints, paid their own way. */
async function printAlbum(page: Page, request: APIRequestContext, studio: string) {
	const account = await createAccount(studio);
	const api = client(request, await apiToken(account.email));
	const res = await api.post('/albums', { title: 'Juniper & Vale' });
	const albumId = ((await res.json()) as { album: { id: string } }).album.id;
	for (const name of ['PF_1.jpg', 'PF_2.jpg']) {
		const photo = await makePhoto(page, name, { width: 1200, height: 800, gps: false });
		const up = await sendAll(api, albumId, photo, photo, { width: 1200, height: 800 });
		await api.post(`/albums/${albumId}/uploads/${up.photoId}/complete`);
	}
	const published = await api.post(`/albums/${albumId}/publish`);
	const { galleryPath } = (await published.json()) as { galleryPath: string };
	await api.patch('/me/selling', {
		onlinePayment: false,
		paymentInstructions: 'Bank transfer to 12-34-56 12345678, with your order number.'
	});
	const list = await api.put('/me/price-list', {
		postagePence: 350,
		products: [
			{
				name: 'Fine art print',
				sizes: [
					{ label: '', unit: 'in', widthTenths: 60, heightTenths: 40, pricePence: 900 },
					{ label: 'A4', unit: 'cm', widthTenths: 297, heightTenths: 210, pricePence: 2400 }
				]
			}
		]
	});
	const sizes = ((await list.json()) as { priceList: { products: { sizes: { id: string }[] }[] } })
		.priceList.products[0].sizes;
	expect((await api.patch(`/albums/${albumId}`, { printOrdersEnabled: true })).status()).toBe(200);
	const key = galleryPath.slice(-8);
	const photos = (
		(await (await request.get(`/api/v1/galleries/${key}/photos`)).json()) as {
			photos: { id: string }[];
		}
	).photos.map((p) => p.id);
	return {
		...account,
		api,
		albumId,
		key,
		path: galleryPath,
		photos,
		sizes: sizes.map((s) => s.id)
	};
}

type Album = Awaited<ReturnType<typeof printAlbum>>;

/** An order of two prints (one of each photo), placed through the API. */
async function printOrder(request: APIRequestContext, a: Album, name = 'Priya Shah-Montgomery') {
	const res = await request.post(`/api/v1/galleries/${a.key}/orders`, {
		data: {
			email: `buyer-${Date.now()}@example.test`,
			name,
			prints: [
				{
					id: 'p1',
					photoId: a.photos[0],
					sizeId: a.sizes[0],
					quantity: 3,
					crop: { x: 0, y: 0, w: 1, h: 1 }
				},
				{
					id: 'p2',
					photoId: a.photos[1],
					sizeId: a.sizes[1],
					quantity: 1,
					crop: { x: 0.0255, y: 0, w: 0.949, h: 1 }
				}
			],
			shipping: {
				name,
				line1: 'Flat 4, The Old Granary, 112 Long Meadow Road',
				line2: 'Little Hadham',
				city: 'Bishop’s Stortford',
				county: 'Hertfordshire',
				postcode: 'sg11 2aa'
			}
		}
	});
	expect(res.status()).toBe(201);
	const placed = (await res.json()) as { token: string; number: number };
	const [{ id }] = await query<{ id: string }>(
		'SELECT id FROM client_order WHERE token_hash = sha2(?, 256)',
		[placed.token]
	);
	return { ...placed, id };
}

const setStatus = (id: string, status: string, tracking: string | null = null) =>
	query(
		'UPDATE client_order SET status = ?, paid_at = now(), status_changed_at = now(), tracking = ?, refunded_at = IF(? = "refunded", now(), NULL) WHERE id = ?',
		[status, tracking, status, id]
	);

async function phoneClient(browser: Browser) {
	const context = await browser.newContext({ baseURL: E2E.origin, viewport: PHONE });
	return context.newPage();
}

test('every Phase 5 photographer screen works on a phone', async ({ page, request }) => {
	const a = await printAlbum(page, request, 'Phone Prints Studio');
	const awaiting = await printOrder(request, a, 'Ada Awaiting');
	const paid = await printOrder(request, a, 'Pip Paid');
	const making = await printOrder(request, a, 'Ivo In-Progress');
	const posted = await printOrder(request, a, 'Sam Sent');
	await setStatus(paid.id, 'paid');
	await setStatus(making.id, 'in_progress');
	await setStatus(posted.id, 'sent', 'https://track.example/AB123456789GB?ref=very-long-reference');
	void awaiting;

	await page.setViewportSize(PHONE);
	await signInWithCode(page, a.email);

	// The board with a print order in every column.
	await page.goto('/orders');
	await expect(page.getByRole('region', { name: 'In progress · 1' })).toBeVisible();
	await expect(page.getByText('4 prints · Juniper & Vale').first()).toBeVisible();
	await checkPhone(page, 'orders-board');

	// Paid: Start; the previews and the print files.
	await page.getByRole('button', { name: new RegExp(`^#${paid.number} Pip`) }).click();
	let detail = page.getByRole('dialog', { name: `Order #${paid.number}` });
	await expect(detail.getByRole('button', { name: 'Start' })).toBeVisible();
	await expect(detail.locator('.crop-thumb img')).toHaveCount(2);
	await expect(detail.getByText('SG11 2AA')).toBeVisible();
	await checkPhone(page, 'order-paid');
	await detail.getByRole('button', { name: 'Close' }).click();

	// In progress: the Mark sent form.
	await page.getByRole('button', { name: new RegExp(`^#${making.number} Ivo`) }).click();
	detail = page.getByRole('dialog', { name: `Order #${making.number}` });
	await detail.getByRole('button', { name: 'Mark sent' }).click();
	await expect(detail.getByLabel('Tracking number or link (optional)')).toBeVisible();
	await checkPhone(page, 'order-in-progress-sending');
	await detail.getByRole('button', { name: 'Not now' }).click();
	await detail.getByRole('button', { name: 'Close' }).click();

	// Sent: a long tracking link, and changing it.
	await page.getByRole('button', { name: new RegExp(`^#${posted.number} Sam`) }).click();
	detail = page.getByRole('dialog', { name: `Order #${posted.number}` });
	await expect(detail.getByRole('link', { name: /track\.example/ })).toBeVisible();
	await checkPhone(page, 'order-sent');
	await detail.getByRole('button', { name: 'Change tracking' }).click();
	await checkPhone(page, 'order-sent-tracking');
	await detail.getByRole('button', { name: 'Not now' }).click();
	await detail.getByRole('button', { name: 'Close' }).click();

	// The album page: its orders, and the warning when deleting it.
	await page.goto(`/albums/${a.albumId}`);
	await page.getByRole('button', { name: 'Delete album' }).click();
	const del = page.getByRole('dialog', { name: 'Delete Juniper & Vale?' });
	await expect(del).toContainText('2 print orders from this album are not sent yet');
	await checkPhone(page, 'album-delete-prints');
	await del.getByRole('button', { name: 'Cancel' }).click();

	// The dark theme.
	await page.goto('/orders');
	await page.getByRole('button', { name: 'Dark theme' }).click();
	await expect(page.getByRole('button', { name: 'Light theme' })).toBeVisible();
	await checkPhone(page, 'orders-board-dark');
	await page.getByRole('button', { name: new RegExp(`^#${paid.number} Pip`) }).click();
	await checkPhone(page, 'order-paid-dark');
	await page
		.getByRole('dialog', { name: `Order #${paid.number}` })
		.getByRole('button', { name: 'Close' })
		.click();
	await page.getByRole('button', { name: 'Light theme' }).click();
});

test('every Phase 5 client screen works on a phone', async ({ page, request, browser }) => {
	const a = await printAlbum(page, request, 'Phone Prints Client');
	const c = await phoneClient(browser);

	// A basket of prints only, with A4 in centimetres.
	await c.goto(a.path);
	await c.getByRole('button', { name: 'Order prints' }).click();
	const panel = c.getByRole('dialog', { name: 'Order a print' });
	await panel.getByRole('radio', { name: 'A4 · 29.7 × 21 cm · £24.00' }).check();
	await panel.getByRole('button', { name: 'Add to basket · £24.00' }).click();
	await c.getByRole('dialog', { name: 'PF_1.jpg' }).getByRole('button', { name: 'Close' }).click();
	await c.getByRole('button', { name: 'Basket (1)' }).click();
	const basket = c.getByRole('dialog', { name: 'Your basket' });
	await expect(basket.getByText('£27.50')).toBeVisible();
	await checkPhone(c, 'basket-prints');

	// The order page in each state.
	const order = await printOrder(request, a);
	await c.goto(`/orders/${order.token}`);
	await expect(c.getByText('Flat 4, The Old Granary, 112 Long Meadow Road')).toBeVisible();
	await checkPhone(c, 'order-awaiting');
	await setStatus(order.id, 'in_progress');
	await c.reload();
	await expect(c.getByText('Being prepared')).toBeVisible();
	await checkPhone(c, 'order-being-prepared');
	await setStatus(order.id, 'sent', 'https://track.example/AB123456789GB?ref=very-long-reference');
	await c.reload();
	await expect(c.getByRole('link', { name: /track\.example/ })).toBeVisible();
	await checkPhone(c, 'order-posted-link');
	await setStatus(order.id, 'refunded');
	await c.reload();
	await expect(c.getByText('Refunded', { exact: true })).toBeVisible();
	await checkPhone(c, 'order-refunded');

	// A photo deleted after the order: no preview, the print still listed.
	expect(
		(await a.api.post(`/albums/${a.albumId}/photos/delete`, { photoIds: [a.photos[1]] })).status()
	).toBe(204);
	await c.reload();
	const prints = c.getByRole('region', { name: 'Your prints' });
	await expect(prints.getByText('PF_2.jpg')).toBeVisible();
	await expect(prints.locator('.crop-thumb img')).toHaveCount(1);
	await checkPhone(c, 'order-photo-deleted');
	await c.context().close();
});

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

// Phase 4 checks (docs/PHASES.md): every screen Phase 4 added, in the states a photographer
// or client would see it, works on a phone: no sideways scrolling, no accessibility failures,
// no control under 24 × 24 pixels. Selling, prices, checkout, orders and refunds are tested in
// their own files. Screenshots go to test-results/phase4/.

const SHOTS = 'test-results/phase4';
mkdirSync(SHOTS, { recursive: true });
const PHONE = { width: 360, height: 740 };
const checkPhone = (page: Page, name: string) => checkOnPhone(page, `${SHOTS}/phone-${name}.png`);

test.beforeEach(() => resetRateLimits());

/** A published album of three photos, selling with online payment off. */
async function sellingAlbum(page: Page, request: APIRequestContext, studio: string) {
	const account = await createAccount(studio);
	const api = client(request, await apiToken(account.email));
	const res = await api.post('/albums', { title: 'Mira & Sol' });
	const albumId = ((await res.json()) as { album: { id: string } }).album.id;
	for (const name of ['PD_1.jpg', 'PD_2.jpg', 'PD_3.jpg']) {
		const photo = await makePhoto(page, name, { width: 1200, height: 800, gps: false });
		const up = await sendAll(api, albumId, photo, photo, { width: 1200, height: 800 });
		await api.post(`/albums/${albumId}/uploads/${up.photoId}/complete`);
	}
	const published = await api.post(`/albums/${albumId}/publish`);
	const { galleryPath } = (await published.json()) as { galleryPath: string };
	await api.patch('/me/selling', {
		onlinePayment: false,
		paymentInstructions: 'Bank transfer to 12-34-56 12345678, with your order number.',
		defaultPhotoPricePence: 300,
		defaultAlbumPricePence: 800
	});
	await api.patch(`/albums/${albumId}`, { downloadMode: 'paid' });
	const [{ id }] = await query<{ id: string }>(
		'SELECT p.id FROM photographer p JOIN user u ON u.id = p.user_id WHERE u.email = ?',
		[account.email]
	);
	const key = galleryPath.slice(-8);
	return { ...account, id, api, albumId, key, path: galleryPath };
}

type Album = Awaited<ReturnType<typeof sellingAlbum>>;

async function placeOrder(request: APIRequestContext, a: Album, wholeAlbum = false) {
	const photos = (await (await request.get(`/api/v1/galleries/${a.key}/photos`)).json()) as {
		photos: { id: string }[];
	};
	const res = await request.post(`/api/v1/galleries/${a.key}/orders`, {
		data: {
			photoIds: wholeAlbum ? [] : [photos.photos[0].id, photos.photos[1].id],
			wholeAlbum,
			email: `buyer-${Date.now()}@example.test`,
			name: 'Priya Shah-Montgomery'
		}
	});
	expect(res.status()).toBe(201);
	return (await res.json()) as { token: string; number: number };
}

const setStatus = (token: string, status: string) =>
	query(
		'UPDATE client_order SET status = ?, paid_at = now(), refunded_at = IF(? = "refunded", now(), NULL) WHERE token_hash = sha2(?, 256)',
		[status, status, token]
	);

async function phoneClient(browser: Browser) {
	const context = await browser.newContext({ baseURL: E2E.origin, viewport: PHONE });
	return context.newPage();
}

test('every Phase 4 photographer screen works on a phone', async ({ page, request }) => {
	const a = await sellingAlbum(page, request, 'Phone Selling');
	await page.setViewportSize(PHONE);
	await signInWithCode(page, a.email);

	// Selling: paying their own way, then each state of a connected Stripe account.
	await page.goto('/account/selling');
	await expect(page.getByRole('heading', { name: 'Selling', level: 1 })).toBeVisible();
	await checkPhone(page, 'selling-own-way');
	for (const [status, due] of [
		['details_needed', 1],
		['active', 0],
		['active', 1],
		['restricted', 0]
	] as const) {
		await query('DELETE FROM seller_account WHERE photographer_id = ?', [a.id]);
		await query(
			'INSERT INTO seller_account (photographer_id, stripe_account_id, status, details_due, created_at, updated_at) VALUES (?, ?, ?, ?, now(), now())',
			[a.id, `acct_phone_${a.id}`, status, due]
		);
		await page.goto('/account/selling');
		await checkPhone(page, `selling-${status}${due ? '-due' : ''}`);
	}
	await query('DELETE FROM seller_account WHERE photographer_id = ?', [a.id]);

	// The editor's Paid option, then the notice when selling stops.
	await page.goto(`/albums/${a.albumId}/design?step=actions`);
	await expect(page.getByLabel('Price per photo (£)')).toBeVisible();
	await checkPhone(page, 'editor-paid');
	await a.api.patch('/me/selling', { onlinePayment: true });
	await page.goto(`/albums/${a.albumId}`);
	await expect(page.getByText("Clients can't buy right now.")).toBeVisible();
	await checkPhone(page, 'album-selling-stopped');
	await a.api.patch('/me/selling', { onlinePayment: false });

	// The Orders page: empty, then with orders, an order's details and the refund question.
	await page.goto('/orders');
	await expect(page.getByText('No orders yet.')).toBeVisible();
	await checkPhone(page, 'orders-empty');
	const first = await placeOrder(request, a);
	await placeOrder(request, a, true);
	await setStatus(first.token, 'sent');
	await page.goto(`/albums/${a.albumId}`);
	await expect(page.getByRole('region', { name: 'Orders' })).toBeVisible();
	await checkPhone(page, 'album-orders');
	await page.goto('/orders');
	await checkPhone(page, 'orders');
	await page.getByRole('button', { name: new RegExp(`^#${first.number} `) }).click();
	const detail = page.getByRole('dialog', { name: `Order #${first.number}` });
	await checkPhone(page, 'order-detail');
	await detail.getByRole('button', { name: 'Mark refunded' }).click();
	await expect(detail.getByText(/Have you returned/)).toBeVisible();
	await checkPhone(page, 'order-refund-question');
	await detail.getByRole('button', { name: 'Keep it' }).click();
	await detail.getByRole('button', { name: 'Close' }).click();

	// The dark theme.
	await page.getByRole('button', { name: 'Dark theme' }).click();
	await expect(page.getByRole('button', { name: 'Light theme' })).toBeVisible();
	await checkPhone(page, 'orders-dark');
	await page.getByRole('button', { name: new RegExp(`^#${first.number} `) }).click();
	await checkPhone(page, 'order-detail-dark');
	await page.goto('/dashboard');
	await checkPhone(page, 'dashboard-dark');
	await page.getByRole('button', { name: 'Light theme' }).click();
});

test('every Phase 4 client screen works on a phone', async ({ page, request, browser }) => {
	const a = await sellingAlbum(page, request, 'Phone Buying');
	const c = await phoneClient(browser);

	// The gallery, the viewer and the basket.
	await c.goto(a.path);
	await expect(c.getByRole('button', { name: 'Basket (0)' })).toBeVisible();
	await checkPhone(c, 'gallery-paid');
	await c.getByRole('button', { name: 'Open PD_1.jpg' }).click();
	await c.getByRole('button', { name: 'Add to basket · £3.00 PD_1.jpg' }).click();
	await checkPhone(c, 'viewer-in-basket');
	await c.getByRole('button', { name: 'Next' }).click();
	await c.getByRole('button', { name: 'Add to basket · £3.00 PD_2.jpg' }).click();
	await c.getByRole('button', { name: 'Close' }).click();
	await c.getByRole('button', { name: 'Basket (2)' }).click();
	const basket = c.getByRole('dialog', { name: 'Your basket' });
	await expect(basket.getByRole('listitem')).toHaveCount(2);
	await checkPhone(c, 'basket');
	await basket.getByRole('button', { name: 'Check out' }).click();
	await basket.getByRole('button', { name: 'Place order' }).click();
	await expect(basket.getByRole('alert')).toBeVisible();
	await checkPhone(c, 'checkout-errors');
	await basket.getByLabel('Email').fill(`phone-${Date.now()}@example.test`);
	await basket.getByLabel('Name').fill('Priya Shah-Montgomery');
	await basket.getByRole('button', { name: 'Place order' }).click();

	// The order page: awaiting payment, paid, refunded, and the files gone.
	await expect(c).toHaveURL(/\/orders\/[A-Za-z0-9_-]{20,}$/);
	const token = c.url().split('/').pop()!;
	await checkPhone(c, 'order-awaiting');
	await setStatus(token, 'sent');
	await c.reload();
	await expect(c.getByRole('link', { name: /^Download all/ })).toBeVisible();
	await checkPhone(c, 'order-paid');

	// Back in the gallery: bought photos, and the orders in the basket.
	await c.goto(a.path);
	await c.getByRole('button', { name: 'Open PD_1.jpg' }).click();
	await expect(c.getByRole('link', { name: 'Bought · Download PD_1.jpg' })).toBeVisible();
	await checkPhone(c, 'viewer-bought');
	await c.getByRole('button', { name: 'Close' }).click();
	await c.getByRole('button', { name: 'Basket (0)' }).click();
	await expect(basket.getByRole('link', { name: /^Order #/ })).toBeVisible();
	await checkPhone(c, 'basket-your-orders');
	await basket.getByRole('button', { name: 'Close' }).click();

	// The whole album in the basket.
	// Choosing the whole album opens the basket.
	await c.getByRole('button', { name: /^Whole album/ }).click();
	await expect(basket).toContainText('The whole album');
	await checkPhone(c, 'basket-whole-album');

	await setStatus(token, 'refunded');
	await c.goto(`/orders/${token}`);
	await expect(c.getByRole('status')).toHaveText('Refunded');
	await checkPhone(c, 'order-refunded');
	await setStatus(token, 'sent');
	expect((await a.api.delete(`/albums/${a.albumId}`)).ok()).toBe(true);
	await c.goto(`/orders/${token}`);
	await expect(c.getByText('These photos are no longer available to download.')).toBeVisible();
	await checkPhone(c, 'order-files-gone');
});

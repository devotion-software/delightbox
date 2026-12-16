import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { E2E } from './env.ts';
import {
	apiToken,
	checkOnPhone,
	createAccount,
	expectAccessible,
	query,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { makePhoto } from './photos.ts';
import { client, sendAll, type Client } from './upload-api.ts';

// Paid downloads (step 27): prices, the Paid option, and the client's basket. The test server
// runs with Stripe off, so photographers sell with online payment off and their instructions.

test.beforeEach(() => resetRateLimits());

type Album = { api: Client; email: string; albumId: string; key: string; path: string };

async function publishedAlbum(page: Page, request: APIRequestContext, studio: string) {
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
	return { api, email: account.email, albumId, key: galleryPath.slice(-8), path: galleryPath };
}

/** Selling ready the only way the test server allows: online payment off, with instructions. */
const sellOwnWay = (a: Album) =>
	a.api.patch('/me/selling', {
		onlinePayment: false,
		paymentInstructions: 'Bank transfer to 12-34-56 12345678',
		defaultPhotoPricePence: 300,
		defaultAlbumPricePence: 500
	});

async function clientPage(browser: Browser) {
	const context = await browser.newContext({ baseURL: E2E.origin });
	return context.newPage();
}

test('Paid needs selling ready and a price; the album page shows the prices', async ({
	page,
	request
}) => {
	const a = await publishedAlbum(page, request, 'Price Light');
	const refused = await a.api.patch(`/albums/${a.albumId}`, {
		downloadMode: 'paid',
		photoPricePence: 300
	});
	expect(refused.status()).toBe(409);
	expect(await refused.json()).toMatchObject({ error: 'cannot_sell' });

	expect((await sellOwnWay(a)).status()).toBe(200);
	const tooCheap = await a.api.patch(`/albums/${a.albumId}`, {
		downloadMode: 'paid',
		photoPricePence: 300,
		albumPricePence: 300
	});
	expect(tooCheap.status()).toBe(400);

	// In the editor, Paid starts from the default prices.
	await signInWithCode(page, a.email);
	await page.goto(`/albums/${a.albumId}/design?step=actions`);
	await page.getByRole('radio', { name: 'Paid' }).check();
	await expect(page.getByLabel('Price per photo (£)')).toHaveValue('3.00');
	await page.getByLabel('Whole album (£, optional)').fill('20');
	await page.getByLabel('Whole album (£, optional)').blur();
	await expect(page.getByText('Saved', { exact: true })).toBeVisible();
	await expectAccessible(page);

	await page.goto(`/albums/${a.albumId}`);
	const panel = page.getByRole('region', { name: 'Paid downloads' });
	await expect(panel).toContainText('£3.00 a photo, or £20.00 for the whole album.');
});

test('a client fills a basket that stays in their browser', async ({ page, request, browser }) => {
	const a = await publishedAlbum(page, request, 'Basket Light');
	await sellOwnWay(a);
	await a.api.patch(`/albums/${a.albumId}`, {
		downloadMode: 'paid',
		photoPricePence: 300,
		albumPricePence: 800
	});

	const c = await clientPage(browser);
	await c.goto(a.path);
	// No free downloads on a paid album.
	await expect(c.getByRole('link', { name: 'Download all' })).toHaveCount(0);
	await expect(c.getByRole('button', { name: 'Basket (0)' })).toBeVisible();

	await c.getByRole('button', { name: 'Open PD_2.jpg' }).click();
	// The viewer is named after the photo it shows.
	const viewer = c.getByRole('dialog', { name: /^PD_/ });
	await expect(viewer.getByRole('link', { name: /Download/ })).toHaveCount(0);
	const add = viewer.getByRole('button', { name: 'Add to basket · £3.00 PD_2.jpg' });
	await add.click();
	await expect(viewer.getByRole('button', { name: 'In basket PD_2.jpg' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await viewer.getByRole('button', { name: 'Next' }).click();
	await viewer.getByRole('button', { name: 'Add to basket · £3.00 PD_3.jpg' }).click();
	await viewer.getByRole('button', { name: 'Close' }).click();
	await expect(c.getByRole('button', { name: 'Basket (2)' })).toBeVisible();

	// Kept in this browser.
	await c.reload();
	await c.getByRole('button', { name: 'Basket (2)' }).click();
	const basket = c.getByRole('dialog', { name: 'Your basket' });
	await expect(basket.getByRole('listitem')).toHaveCount(2);
	await expect(basket).toContainText('£6.00');
	await expectAccessible(c);

	// Three photos would cost more than the album.
	await basket.getByRole('button', { name: 'Remove PD_3.jpg' }).click();
	await expect(basket).toContainText('£3.00');
	await basket.getByRole('button', { name: 'Close' }).click();
	await c.getByRole('button', { name: 'Open PD_1.jpg' }).click();
	await c.getByRole('button', { name: 'Add to basket · £3.00 PD_1.jpg' }).click();
	await c.getByRole('button', { name: 'Next' }).click();
	await c.getByRole('button', { name: 'Next' }).click();
	await c.getByRole('button', { name: 'Add to basket · £3.00 PD_3.jpg' }).click();
	await c.getByRole('button', { name: 'Close' }).click();
	await c.getByRole('button', { name: 'Basket (3)' }).click();
	await expect(basket).toContainText('The whole album is £8.00, no more than these 3 photos.');
	await basket.getByRole('button', { name: 'Get the whole album' }).click();
	await expect(basket).toContainText('The whole album (3 photos)');
	await expect(basket).toContainText('£8.00');
	await basket.getByRole('button', { name: 'Close' }).click();
	await expect(c.getByRole('button', { name: 'Basket (1)' })).toBeVisible();

	// Another browser has its own, empty basket.
	const other = await clientPage(browser);
	await other.goto(a.path);
	await expect(other.getByRole('button', { name: 'Basket (0)' })).toBeVisible();
});

test('the basket quote prices from the server and drops photos not in the album', async ({
	page,
	request
}) => {
	const a = await publishedAlbum(page, request, 'Quote Light');
	await sellOwnWay(a);
	const free = await request.post(`/api/v1/galleries/${a.key}/basket/quote`, {
		data: { photoIds: [] }
	});
	expect(free.status()).toBe(409);
	expect(await free.json()).toMatchObject({ error: 'not_for_sale' });

	// No whole-album price (the default would fill it in otherwise).
	await a.api.patch(`/albums/${a.albumId}`, {
		downloadMode: 'paid',
		photoPricePence: 450,
		albumPricePence: null
	});
	const photos = (await (await request.get(`/api/v1/galleries/${a.key}/photos`)).json()) as {
		photos: { id: string }[];
	};
	const res = await request.post(`/api/v1/galleries/${a.key}/basket/quote`, {
		data: { photoIds: [photos.photos[0].id, 'a'.repeat(25)], wholeAlbum: true }
	});
	expect(res.status()).toBe(200);
	expect(await res.json()).toMatchObject({
		lines: [{ kind: 'photo', photoId: photos.photos[0].id, pence: 450 }],
		totalPence: 450,
		missing: ['a'.repeat(25)],
		albumUnavailable: true,
		open: true
	});
	const bad = await request.post(`/api/v1/galleries/${a.key}/basket/quote`, {
		data: { photoIds: ['<script>'] }
	});
	expect(bad.status()).toBe(400);
});

test('while selling is stopped, prices show but nothing can be bought', async ({
	page,
	request,
	browser
}) => {
	const a = await publishedAlbum(page, request, 'Closed Light');
	await sellOwnWay(a);
	await a.api.patch(`/albums/${a.albumId}`, { downloadMode: 'paid', photoPricePence: 300 });
	// Online payment back on, with Stripe off on this server: selling stops.
	await a.api.patch('/me/selling', { onlinePayment: true });

	const c = await clientPage(browser);
	await c.goto(a.path);
	await expect(c.getByText("Photos can't be bought right now.")).toBeVisible();
	await expect(c.getByRole('button', { name: /^Basket/ })).toHaveCount(0);

	// The album stays paid and its other settings still save.
	const saved = await a.api.patch(`/albums/${a.albumId}`, {
		downloadMode: 'paid',
		favouritesEnabled: false
	});
	expect(saved.status()).toBe(200);
	await signInWithCode(page, a.email);
	await page.goto(`/albums/${a.albumId}`);
	await expect(page.getByRole('region', { name: 'Paid downloads' })).toContainText(
		"Clients can't buy right now."
	);
});

test('the basket fits a phone', async ({ page, request, browser }) => {
	const a = await publishedAlbum(page, request, 'Phone Basket');
	await sellOwnWay(a);
	await a.api.patch(`/albums/${a.albumId}`, {
		downloadMode: 'paid',
		photoPricePence: 300,
		albumPricePence: 800
	});
	const context = await browser.newContext({
		baseURL: E2E.origin,
		viewport: { width: 375, height: 812 }
	});
	const c = await context.newPage();
	await c.goto(a.path);
	await c.getByRole('button', { name: 'Open PD_1.jpg' }).click();
	await c.getByRole('button', { name: 'Add to basket · £3.00 PD_1.jpg' }).click();
	await c.getByRole('button', { name: 'Close' }).click();
	await c.getByRole('button', { name: 'Basket (1)' }).click();
	await expect(c.getByRole('dialog', { name: 'Your basket' })).toBeVisible();
	const overflow = await c.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(overflow).toBe(0);
});

/** The newest email to this address with this subject, from Mailpit: its text. */
async function emailTo(to: string, subject: RegExp) {
	let text = '';
	await expect
		.poll(
			async () => {
				const search = await fetch(
					`${E2E.mailpitUrl}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`
				);
				const { messages } = (await search.json()) as {
					messages: { ID: string; Subject: string }[];
				};
				const found = messages.find((m) => subject.test(m.Subject));
				if (!found) return '';
				const message = await fetch(`${E2E.mailpitUrl}/api/v1/message/${found.ID}`);
				text = ((await message.json()) as { Text: string }).Text;
				return text;
			},
			{ message: `email to ${to}`, timeout: 15_000 }
		)
		.toBeTruthy();
	return text;
}

test('a client orders, pays the photographer their way, then downloads', async ({
	page,
	request,
	browser
}) => {
	const a = await publishedAlbum(page, request, 'Order Light');
	await sellOwnWay(a);
	await a.api.patch(`/albums/${a.albumId}`, {
		downloadMode: 'paid',
		photoPricePence: 300,
		albumPricePence: 800
	});

	const c = await clientPage(browser);
	await c.goto(a.path);
	await c.getByRole('button', { name: 'Open PD_1.jpg' }).click();
	await c.getByRole('button', { name: 'Add to basket · £3.00 PD_1.jpg' }).click();
	await c.getByRole('button', { name: 'Next' }).click();
	await c.getByRole('button', { name: 'Add to basket · £3.00 PD_2.jpg' }).click();
	await c.getByRole('button', { name: 'Close' }).click();
	await c.getByRole('button', { name: 'Basket (2)' }).click();
	const basket = c.getByRole('dialog', { name: 'Your basket' });
	await basket.getByRole('button', { name: 'Check out' }).click();
	await basket.getByRole('button', { name: 'Place order' }).click();
	await expect(basket.getByRole('alert')).toHaveText('Enter your email address');
	const buyer = `buyer-${Date.now()}@example.test`;
	await basket.getByLabel('Email').fill(buyer);
	await basket.getByLabel('Name').fill('Bea Buyer');
	await expectAccessible(c);
	await basket.getByRole('button', { name: 'Place order' }).click();

	// The private order page: how to pay, nothing to download yet.
	await expect(c).toHaveURL(/\/orders\/[A-Za-z0-9_-]{20,}$/);
	const orderUrl = c.url();
	const token = orderUrl.split('/').pop()!;
	await expect(c.getByRole('heading', { name: /^Order #\d+$/ })).toBeVisible();
	await expect(c.getByRole('status')).toHaveText('Awaiting payment');
	await expect(c.getByText('Bank transfer to 12-34-56 12345678')).toBeVisible();
	await expect(c.getByText('£6.00')).toBeVisible();
	await expect(c.getByRole('link', { name: /^Download/ })).toHaveCount(0);
	await expectAccessible(c);

	// Emailed to the buyer, with the link and how to pay; the photographer is told too.
	const toBuyer = await emailTo(buyer, /how to pay$/);
	expect(toBuyer).toContain(orderUrl);
	expect(toBuyer).toContain('Bank transfer to 12-34-56 12345678');
	expect(await emailTo(a.email, /^New order #\d+: £6\.00$/)).toContain('Bea Buyer');

	// Files stay locked until it is paid.
	const order = (await (await request.get(`/api/v1/orders/${token}`)).json()) as {
		order: { status: string; items: { photoId: string }[]; downloads: unknown };
	};
	expect(order.order).toMatchObject({ status: 'awaiting_payment', downloads: null });
	const locked = await request.get(
		`/api/v1/orders/${token}/photos/${order.order.items[0].photoId}/download`,
		{ maxRedirects: 0 }
	);
	expect(locked.status()).toBe(403);
	expect((await request.get(`/api/v1/orders/${token}/zip`)).status()).toBe(403);

	// The photographer marks it paid (the button arrives in step 29).
	await query(
		`update client_order set status = 'paid', paid_at = now() where token_hash = sha2(?, 256)`,
		[token]
	);
	await c.reload();
	await expect(c.getByRole('status')).toHaveText('Paid');
	await expect(c.getByRole('link', { name: 'Download PD_1.jpg' })).toBeVisible();
	await expect(c.getByRole('link', { name: 'Download all (2)' })).toBeVisible();
	await expectAccessible(c);
	const one = await request.get(
		`/api/v1/orders/${token}/photos/${order.order.items[0].photoId}/download`,
		{ maxRedirects: 0 }
	);
	expect(one.status()).toBe(302);
	const zip = await request.get(`/api/v1/orders/${token}/zip`);
	expect(zip.status()).toBe(200);
	expect(zip.headers()['content-type']).toBe('application/zip');

	// Back in the gallery, bought photos offer their download, and the order is listed.
	await c.goto(a.path);
	await c.getByRole('button', { name: 'Open PD_1.jpg' }).click();
	await expect(c.getByRole('link', { name: 'Bought · Download PD_1.jpg' })).toBeVisible();
	await c.getByRole('button', { name: 'Close' }).click();
	await c.getByRole('button', { name: 'Basket (0)' }).click();
	await expect(basket.getByRole('link', { name: /^Order #\d+$/ })).toBeVisible();

	// On a phone.
	await c.setViewportSize({ width: 375, height: 812 });
	await c.goto(orderUrl);
	await checkOnPhone(c, 'test-results/order-phone.png');
});

test('order links are private: wrong tokens are refused and limited', async ({ request }) => {
	for (let i = 0; i < 30; i++)
		expect((await request.get(`/api/v1/orders/${'x'.repeat(32)}${i}`)).status()).toBe(404);
	const limited = await request.get(`/api/v1/orders/${'y'.repeat(32)}`);
	expect(limited.status()).toBe(429);
});

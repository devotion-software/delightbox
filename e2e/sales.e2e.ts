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

test('the photographer marks an order paid, refunds it and sends a new link', async ({
	page,
	request
}) => {
	const a = await publishedAlbum(page, request, 'Board Light');
	await sellOwnWay(a);
	await a.api.patch(`/albums/${a.albumId}`, { downloadMode: 'paid', photoPricePence: 300 });
	const photos = (await (await request.get(`/api/v1/galleries/${a.key}/photos`)).json()) as {
		photos: { id: string }[];
	};
	const place = async (name: string) => {
		const res = await request.post(`/api/v1/galleries/${a.key}/orders`, {
			data: {
				photoIds: [photos.photos[0].id, photos.photos[1].id],
				email: `${name.toLowerCase()}-${Date.now()}@example.test`,
				name
			}
		});
		expect(res.status()).toBe(201);
		return (await res.json()) as { token: string; number: number };
	};
	const first = await place('Priya');
	const second = await place('Tom');

	await signInWithCode(page, a.email);
	// Waiting orders show as a badge on the Orders button.
	await page.getByRole('link', { name: 'Orders 2 waiting' }).click();
	await expect(page).toHaveURL(/\/orders$/);
	await expect(page.getByRole('link', { name: 'Orders' })).toHaveAttribute('aria-current', 'page');
	const awaiting = page.getByRole('region', { name: 'Awaiting payment · 2' });
	await expect(awaiting.getByText(`#${first.number} Priya`)).toBeVisible();
	await expectAccessible(page);

	// Mark paid from the card: the buyer's downloads unlock.
	await awaiting.getByRole('button', { name: `Mark paid #${first.number}` }).click();
	await expect(page.getByRole('status')).toContainText(`Order #${first.number} is paid`);
	await expect(page.getByRole('region', { name: 'Sent · 1' })).toBeVisible();
	const order = async (token: string) =>
		(await (await request.get(`/api/v1/orders/${token}`)).json()) as {
			order: { status: string; downloads: unknown };
		};
	expect((await order(first.token)).order).toMatchObject({ status: 'sent' });
	expect((await order(first.token)).order.downloads).not.toBeNull();

	// Refund it (paid their own way): confirm, then the downloads lock.
	await page.getByRole('button', { name: new RegExp(`^#${first.number} Priya`) }).click();
	const detail = page.getByRole('dialog', { name: `Order #${first.number}` });
	await expect(detail.getByText('Your own way')).toBeVisible();
	await expectAccessible(page);
	await detail.getByRole('button', { name: 'Mark refunded' }).click();
	await expect(detail.getByText(`Have you returned £6.00 to Priya?`)).toBeVisible();
	await detail.getByRole('button', { name: 'Mark refunded' }).click();
	await expect(detail.getByRole('status')).toContainText('is refunded');
	expect((await order(first.token)).order).toMatchObject({ status: 'refunded', downloads: null });

	// A new link for the other order: the old one stops working.
	await detail.getByRole('button', { name: 'Close' }).click();
	await page.getByRole('button', { name: new RegExp(`^#${second.number} Tom`) }).click();
	const other = page.getByRole('dialog', { name: `Order #${second.number}` });
	await other.getByRole('button', { name: 'Send a new link' }).click();
	await expect(other.getByRole('status')).toContainText('A new link is on its way');
	expect((await request.get(`/api/v1/orders/${second.token}`)).status()).toBe(404);
	await other.getByRole('button', { name: 'Cancel order' }).click();
	await expect(other.getByText('Cancelled', { exact: true })).toBeVisible();
	await other.getByRole('button', { name: 'Close' }).click();
	await expect(page.getByText('Refunded and cancelled · 2')).toBeVisible();

	// The album page lists them; on a phone the board fits.
	await page.goto(`/albums/${a.albumId}`);
	await expect(
		page
			.getByRole('region', { name: 'Orders' })
			.getByRole('link', { name: `#${first.number} Priya` })
	).toBeVisible();
	await page.setViewportSize({ width: 375, height: 812 });
	await page.goto('/orders');
	await checkOnPhone(page, 'test-results/orders-board-phone.png');
});

test('another photographer cannot see or change an order', async ({ page, request }) => {
	const a = await publishedAlbum(page, request, 'Mine Light');
	await sellOwnWay(a);
	await a.api.patch(`/albums/${a.albumId}`, { downloadMode: 'paid', photoPricePence: 300 });
	const photos = (await (await request.get(`/api/v1/galleries/${a.key}/photos`)).json()) as {
		photos: { id: string }[];
	};
	await request.post(`/api/v1/galleries/${a.key}/orders`, {
		data: { photoIds: [photos.photos[0].id], email: 'x@example.test', name: 'X' }
	});
	const [mine] = ((await (await a.api.get('/me/orders')).json()) as { orders: { id: string }[] })
		.orders;
	const other = await publishedAlbum(page, request, 'Other Light');
	expect((await other.api.get(`/me/orders/${mine.id}`)).status()).toBe(404);
	expect((await other.api.post(`/me/orders/${mine.id}/mark-paid`)).status()).toBe(404);
	expect((await other.api.post(`/me/orders/${mine.id}/refund`)).status()).toBe(404);
	expect((await other.api.post(`/me/orders/${mine.id}/link`)).status()).toBe(404);
	expect(((await (await other.api.get('/me/orders')).json()) as { orders: [] }).orders).toEqual([]);
	// Signed out, the board is not there.
	expect((await request.get('/api/v1/me/orders', { headers: { cookie: '' } })).status()).toBe(401);
});

test('turning selling off makes a plain gallery site, and back on restores it', async ({
	page,
	request,
	browser
}) => {
	const a = await publishedAlbum(page, request, 'Plain Light');
	await sellOwnWay(a);
	await a.api.patch(`/albums/${a.albumId}`, { downloadMode: 'paid', photoPricePence: 300 });

	await signInWithCode(page, a.email);
	await page.getByRole('button', { name: 'Account' }).click();
	await page.getByRole('link', { name: 'Selling' }).click();
	await page.getByRole('button', { name: 'Turn selling off' }).click();
	await expect(page.getByRole('button', { name: 'Turn selling on' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'How clients pay' })).toHaveCount(0);
	await expectAccessible(page);

	// No Orders or Price list anywhere.
	const nav = page.getByRole('navigation', { name: 'Main' });
	await expect(nav.getByRole('link', { name: /Orders/ })).toHaveCount(0);
	await page.getByRole('button', { name: 'Account' }).click();
	await expect(page.getByRole('link', { name: 'Price list' })).toHaveCount(0);
	await page.keyboard.press('Escape');

	// The paid album is paused, its price kept.
	await page.goto(`/albums/${a.albumId}`);
	await expect(page.getByRole('heading', { name: 'Paid downloads, paused' })).toBeVisible();
	await page.goto(`/albums/${a.albumId}/design?step=actions`);
	await expect(page.getByRole('group', { name: 'Print orders' })).toHaveCount(0);
	await expect(page.getByText(/Paused: selling is off/)).toBeVisible();
	const view = await a.api.get(`/albums/${a.albumId}`);
	expect(((await view.json()) as { album: { downloadMode: string } }).album.downloadMode).toBe(
		'paid'
	);

	// Clients see the photos to view only: no basket, no downloads.
	const c = await clientPage(browser);
	await c.goto(a.path);
	await c.getByRole('button', { name: 'Open PD_2.jpg' }).click();
	const viewer = c.getByRole('dialog', { name: /^PD_/ });
	await expect(viewer.getByRole('button', { name: /Add to basket/ })).toHaveCount(0);
	await expect(viewer.getByRole('link', { name: /Download/ })).toHaveCount(0);
	const order = await request.post(`/api/v1/galleries/${a.key}/orders`, {
		data: { photoIds: [], wholeAlbum: true, email: 'bea@example.test', name: 'Bea' }
	});
	expect(order.status()).toBe(409);

	// Back on: selling as before.
	await page.goto('/account/selling');
	await page.getByRole('button', { name: 'Turn selling on' }).click();
	await expect(page.getByRole('heading', { name: 'How clients pay' })).toBeVisible();
	await expect(nav.getByRole('link', { name: /Orders/ })).toBeVisible();
	await c.reload();
	await c.getByRole('button', { name: 'Open PD_2.jpg' }).click();
	await expect(
		c.getByRole('dialog', { name: /^PD_/ }).getByRole('button', { name: /Add to basket/ })
	).toBeVisible();
	await c.context().close();
});

test('selling cannot be turned off while an order is waiting', async ({ page, request }) => {
	const a = await publishedAlbum(page, request, 'Busy Light');
	await sellOwnWay(a);
	await a.api.patch(`/albums/${a.albumId}`, { downloadMode: 'paid', photoPricePence: 300 });
	const placed = await request.post(`/api/v1/galleries/${a.key}/orders`, {
		data: { photoIds: [], wholeAlbum: true, email: 'bea@example.test', name: 'Bea' }
	});
	expect(placed.status()).toBe(201);
	const refused = await a.api.patch('/me/selling', { sellingEnabled: false });
	expect(refused.status()).toBe(409);
	expect(await refused.json()).toMatchObject({ error: 'orders_open' });
	await signInWithCode(page, a.email);
	await page.goto('/account/selling');
	await page.getByRole('button', { name: 'Turn selling off' }).click();
	await expect(page.getByText('Finish or cancel the order still waiting first.')).toBeVisible();
});

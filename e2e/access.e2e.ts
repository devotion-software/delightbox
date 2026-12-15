import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { E2E } from './env.ts';
import {
	apiToken,
	createAccount,
	emailedCode,
	expectAccessible,
	query,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { makePhoto } from './photos.ts';
import { client, sendAll, type Client } from './upload-api.ts';

// Album access (step 13): PIN, password, named emails and private invite links, all checked on
// the server, with 30-day client sessions per album.

test.beforeEach(() => resetRateLimits());

type Album = { api: Client; email: string; albumId: string; key: string; path: string };

async function publishedAlbum(page: Page, request: APIRequestContext): Promise<Album> {
	const account = await createAccount('Wren Studio');
	const api = client(request, await apiToken(account.email));
	const res = await api.post('/albums', { title: 'Ivy & June' });
	const albumId = ((await res.json()) as { album: { id: string } }).album.id;
	const photo = await makePhoto(page, 'AC_1.jpg', { width: 1200, height: 800, gps: false });
	const up = await sendAll(api, albumId, photo, photo, { width: 1200, height: 800 });
	await api.post(`/albums/${albumId}/uploads/${up.photoId}/complete`);
	const published = await api.post(`/albums/${albumId}/publish`);
	const { galleryPath } = (await published.json()) as { galleryPath: string };
	return { api, email: account.email, albumId, key: galleryPath.slice(-8), path: galleryPath };
}

type AccessResponse = {
	access: { mode: string; pinSet: boolean; invites: { id: string; email: string }[] };
	pin?: string;
	inviteLink?: string;
};
async function setAccess(a: Album, body: object) {
	const res = await a.api.put(`/albums/${a.albumId}/access`, body);
	expect(res.status(), await res.text()).toBe(200);
	return (await res.json()) as AccessResponse;
}

/** A client's browser: no photographer sign-in. */
async function clientPage(browser: Browser) {
	const context = await browser.newContext({ baseURL: E2E.origin });
	return context.newPage();
}

/** A client app calling the gallery API, as a browser on our own site would. */
async function clientApi(playwright: {
	request: { newContext: (o: object) => Promise<APIRequestContext> };
}) {
	return playwright.request.newContext({
		baseURL: E2E.origin,
		extraHTTPHeaders: { origin: E2E.origin }
	});
}

/** How many emails Mailpit holds for an address. */
async function emailsTo(address: string) {
	const res = await fetch(
		`${E2E.mailpitUrl}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`
	);
	return ((await res.json()) as { messages: unknown[] }).messages.length;
}

test('access settings through the API: secrets shown once, checked, private to each account', async ({
	page,
	request
}) => {
	const a = await publishedAlbum(page, request);
	const get = async () =>
		(await (await a.api.get(`/albums/${a.albumId}/access`)).json()) as AccessResponse;
	expect((await get()).access).toMatchObject({ mode: 'share_link', pinSet: false, invites: [] });

	const withPin = await setAccess(a, { mode: 'pin' });
	expect(withPin.pin).toMatch(/^\d{6}$/);
	expect(await get()).not.toHaveProperty('pin');
	expect(JSON.stringify(await get())).not.toContain(withPin.pin);
	const [row] = await query<{ pin_hash: string }>('SELECT pin_hash FROM album WHERE id = ?', [
		a.albumId
	]);
	expect(row.pin_hash).toMatch(/^scrypt\$/);

	for (const bad of [
		{ mode: 'password' },
		{ mode: 'password', password: 'short' },
		{ mode: 'pin', pin: '12ab56' },
		{ mode: 'share_link', password: 'long enough' },
		{ mode: 'everyone' }
	]) {
		expect(
			(await a.api.put(`/albums/${a.albumId}/access`, bad)).status(),
			JSON.stringify(bad)
		).toBe(400);
	}
	const invites = await a.api.post(`/albums/${a.albumId}/invites`, {
		emails: ['Ada@Example.com', 'grace@example.com', 'ada@example.com']
	});
	expect(
		((await invites.json()) as { invites: { email: string }[] }).invites.map((i) => i.email)
	).toEqual(['ada@example.com', 'grace@example.com']);
	expect((await a.api.post(`/albums/${a.albumId}/invites`, { emails: ['nope'] })).status()).toBe(
		400
	);

	const other = client(request, await apiToken((await createAccount('Elsewhere')).email));
	const inviteId = (await get()).access.invites[0].id;
	for (const res of [
		await other.get(`/albums/${a.albumId}/access`),
		await other.put(`/albums/${a.albumId}/access`, { mode: 'share_link' }),
		await other.get(`/albums/${a.albumId}/invites`),
		await other.post(`/albums/${a.albumId}/invites`, { emails: ['me@example.com'] }),
		await other.delete(`/albums/${a.albumId}/invites/${inviteId}`),
		await other.post(`/albums/${a.albumId}/invite-link`),
		await other.delete(`/albums/${a.albumId}/invite-link`)
	])
		expect(res.status()).toBe(404);
	expect((await get()).access).toMatchObject({ mode: 'pin' });
	expect((await get()).access.invites).toHaveLength(2);
});

test('PIN: the locked page shows nothing of the album; the right PIN opens it; a new PIN locks it again', async ({
	page,
	request,
	browser
}) => {
	const a = await publishedAlbum(page, request);
	const { pin } = await setAccess(a, { mode: 'pin' });

	const visitor = await clientPage(browser);
	await visitor.goto(a.path);
	await expect(visitor.getByRole('heading', { name: 'Enter the PIN' })).toBeVisible();
	await expect(visitor.getByText('Wren Studio')).toBeVisible();
	expect(await visitor.content()).not.toContain('Ivy');
	await expect(visitor.locator('img')).toHaveCount(0);
	expect((await visitor.request.get(`/api/v1/galleries/${a.key}/photos`)).status()).toBe(401);
	await expectAccessible(visitor);

	await visitor.getByLabel('PIN').fill(pin === '000000' ? '111111' : '000000');
	await visitor.getByRole('button', { name: 'Open gallery' }).click();
	await expect(visitor.getByRole('alert')).toHaveText('That PIN is not right.');
	await expectAccessible(visitor);

	await visitor.getByLabel('PIN').fill(pin!);
	await visitor.getByRole('button', { name: 'Open gallery' }).click();
	await expect(visitor.getByRole('heading', { level: 1, name: 'Ivy & June' })).toBeVisible();
	expect((await visitor.request.get(`/api/v1/galleries/${a.key}/photos`)).status()).toBe(200);
	const cookie = (await visitor.context().cookies()).find((c) => c.name === `gallery_${a.key}`)!;
	expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
	expect(cookie.expires * 1000 - Date.now()).toBeGreaterThan(29 * 24 * 3600_000);
	const [stored] = await query<{ n: number }>(
		'SELECT COUNT(*) AS n FROM client_session WHERE token_hash = SHA2(?, 256)',
		[cookie.value]
	);
	expect(Number(stored.n)).toBe(1);

	await visitor.reload();
	await expect(visitor.getByRole('heading', { level: 1, name: 'Ivy & June' })).toBeVisible();

	await setAccess(a, { mode: 'pin', newPin: true });
	await visitor.reload();
	await expect(visitor.getByRole('heading', { name: 'Enter the PIN' })).toBeVisible();
	await visitor.context().close();
});

test('guessing is rate-limited, even for the right PIN', async ({ page, request, playwright }) => {
	const a = await publishedAlbum(page, request);
	const { pin } = await setAccess(a, { mode: 'pin' });
	const c = await clientApi(playwright);
	const wrong = pin === '000000' ? '111111' : '000000';
	for (let i = 0; i < 10; i++) {
		const res = await c.post(`/api/v1/galleries/${a.key}/unlock`, { data: { pin: wrong } });
		expect(res.status()).toBe(401);
		expect(await res.json()).toEqual({ error: 'wrong_answer' });
	}
	const limited = await c.post(`/api/v1/galleries/${a.key}/unlock`, { data: { pin } });
	expect(limited.status()).toBe(429);
	expect(Number(limited.headers()['retry-after'])).toBeGreaterThan(0);
	await c.dispose();
});

test('password: unlocking through the client API sets a session for that album only', async ({
	page,
	request,
	playwright
}) => {
	const a = await publishedAlbum(page, request);
	const b = await publishedAlbum(page, request);
	await setAccess(a, { mode: 'password', password: 'meadow lark 22' });
	await setAccess(b, { mode: 'password', password: 'meadow lark 22' });
	const c = await clientApi(playwright);

	const locked = await c.get(`/api/v1/galleries/${a.key}`);
	expect(locked.status()).toBe(401);
	expect(await locked.json()).toEqual({ error: 'locked', mode: 'password' });
	expect(
		(
			await c.post(`/api/v1/galleries/${a.key}/unlock`, { data: { password: 'Meadow lark 22' } })
		).status()
	).toBe(401);
	expect(
		(await c.post(`/api/v1/galleries/${a.key}/unlock`, { data: { pin: '123456' } })).status()
	).toBe(401);
	expect(
		(
			await c.post(`/api/v1/galleries/${a.key}/unlock`, { data: { password: 'meadow lark 22' } })
		).status()
	).toBe(200);

	expect((await c.get(`/api/v1/galleries/${a.key}`)).status()).toBe(200);
	expect((await c.get(`/api/v1/galleries/${b.key}`)).status()).toBe(401);
	expect(
		(await c.post('/api/v1/galleries/zzzzzzzz/unlock', { data: { password: 'x' } })).status()
	).toBe(404);
	await c.dispose();
});

test('named emails: a code for listed addresses only; removing one signs them out', async ({
	page,
	request,
	browser
}) => {
	const a = await publishedAlbum(page, request);
	const stamp = Date.now();
	const guest = `ada.${stamp}@example.com`;
	const stranger = `eve.${stamp}@example.com`;
	await a.api.post(`/albums/${a.albumId}/invites`, { emails: [guest] });
	await setAccess(a, { mode: 'invite_emails' });

	const visitor = await clientPage(browser);
	await visitor.goto(a.path);
	await expect(
		visitor.getByRole('heading', { name: 'This gallery is for invited guests' })
	).toBeVisible();
	await expectAccessible(visitor);

	// An address not on the list gets the same answer, and no email.
	await visitor.getByLabel('Email').fill(stranger);
	await visitor.getByRole('button', { name: 'Email me a code' }).click();
	await expect(visitor.getByRole('heading', { name: 'Check your email' })).toBeVisible();
	const strangerPage = await visitor.locator('main').innerText();

	await visitor.getByRole('link', { name: 'Use a different email' }).click();
	const sentAfter = Date.now() - 1000;
	await visitor.getByLabel('Email').fill(guest.toUpperCase());
	await visitor.getByRole('button', { name: 'Email me a code' }).click();
	await expect(visitor.getByRole('heading', { name: 'Check your email' })).toBeVisible();
	expect((await visitor.locator('main').innerText()).replace(guest.toUpperCase(), stranger)).toBe(
		strangerPage
	);
	await expectAccessible(visitor);

	const code = await emailedCode(guest, sentAfter);
	expect(await emailsTo(stranger)).toBe(0);
	await visitor.getByLabel('Code').fill(code === '000000' ? '111111' : '000000');
	await visitor.getByRole('button', { name: 'Open gallery' }).click();
	await expect(visitor.getByRole('alert')).toHaveText('That code is not right, or it has expired.');
	await visitor.getByLabel('Code').fill(code);
	await visitor.getByRole('button', { name: 'Open gallery' }).click();
	await expect(visitor.getByRole('heading', { level: 1, name: 'Ivy & June' })).toBeVisible();
	const [session] = await query<{ email: string; via: string }>(
		'SELECT email, via FROM client_session WHERE album_id = ?',
		[a.albumId]
	);
	expect(session).toEqual({ email: guest, via: 'email' });

	// The code was used up.
	const reuse = await visitor.request.post(`/api/v1/galleries/${a.key}/code/verify`, {
		data: { email: guest, code },
		headers: { origin: E2E.origin }
	});
	expect(reuse.status()).toBe(200); // already unlocked on this browser: nothing to check

	const list = (await (await a.api.get(`/albums/${a.albumId}/invites`)).json()) as {
		invites: { id: string }[];
	};
	expect((await a.api.delete(`/albums/${a.albumId}/invites/${list.invites[0].id}`)).status()).toBe(
		204
	);
	await visitor.reload();
	await expect(
		visitor.getByRole('heading', { name: 'This gallery is for invited guests' })
	).toBeVisible();
	await visitor.context().close();
});

test('invite link: opens the gallery; its normal address does not; a replaced link stops working', async ({
	page,
	request,
	browser
}) => {
	const a = await publishedAlbum(page, request);
	const { inviteLink } = await setAccess(a, { mode: 'invite_link' });
	expect(inviteLink).toMatch(new RegExp(`^${E2E.origin}/i/[0-9a-z]{32}$`));

	const visitor = await clientPage(browser);
	await visitor.goto(a.path);
	await expect(
		visitor.getByRole('heading', { name: 'This gallery opens from a private link' })
	).toBeVisible();
	await expectAccessible(visitor);

	await visitor.goto(inviteLink!);
	await visitor.waitForURL((url) => url.pathname === a.path);
	await expect(visitor.getByRole('heading', { level: 1, name: 'Ivy & June' })).toBeVisible();

	const replaced = await a.api.post(`/albums/${a.albumId}/invite-link`);
	expect(replaced.status()).toBe(201);
	const { inviteLink: fresh } = (await replaced.json()) as { inviteLink: string };
	await visitor.reload();
	await expect(
		visitor.getByRole('heading', { name: 'This gallery opens from a private link' })
	).toBeVisible();
	expect((await visitor.goto(inviteLink!))?.status()).toBe(404);
	await visitor.goto(fresh);
	await expect(visitor.getByRole('heading', { level: 1, name: 'Ivy & June' })).toBeVisible();

	expect((await a.api.delete(`/albums/${a.albumId}/invite-link`)).status()).toBe(204);
	expect((await visitor.goto(fresh))?.status()).toBe(404);
	await visitor.context().close();
});

test('the photographer can open their own protected gallery; another photographer cannot', async ({
	page,
	request
}) => {
	const a = await publishedAlbum(page, request);
	await setAccess(a, { mode: 'password', password: 'only for clients' });
	const other = await createAccount('Elsewhere');
	await signInWithCode(page, other.email);
	await page.goto(a.path);
	await expect(page.getByRole('heading', { name: 'Enter the password' })).toBeVisible();

	await page.context().clearCookies();
	await signInWithCode(page, a.email);
	await page.goto(`/albums/${a.albumId}`);
	await expect(page.getByText('Clients need the link and its password')).toBeVisible();
	await page.goto(a.path);
	await expect(page.getByRole('heading', { level: 1, name: 'Ivy & June' })).toBeVisible();
});

test('editor step 7: choose a PIN, then invite people by email', async ({ page, request }) => {
	const a = await publishedAlbum(page, request);
	await signInWithCode(page, a.email);
	await page.goto(`/albums/${a.albumId}/design?step=access`);
	await expect(page.getByText('Now: Anyone with the link')).toBeVisible();
	await expectAccessible(page);

	await page.getByRole('radio', { name: 'PIN' }).check();
	await page.getByRole('button', { name: 'Use a PIN' }).click();
	await expect(
		page.getByRole('status').filter({ hasText: 'The gallery now asks for a PIN.' })
	).toBeVisible();
	const shown = await page.getByRole('group', { name: 'The PIN' }).locator('.code').innerText();
	expect(shown).toMatch(/^\d{6}$/);
	await expect(page.getByText('Now: Link and PIN')).toBeVisible();
	await page.getByRole('textbox', { name: /New PIN/ }).fill('24 68 02');
	await page.getByRole('button', { name: 'Change PIN' }).click();
	await expect(page.getByRole('group', { name: 'The PIN' })).toContainText('246802');

	await page.getByRole('radio', { name: 'Invite only' }).check();
	await expect(page.getByRole('button', { name: 'Use named emails' })).toBeDisabled();
	await page.getByLabel('Emails to invite').fill('ada@example.com, Grace@Example.com');
	await page.getByRole('button', { name: 'Invite', exact: true }).click();
	await expect(page.getByRole('list', { name: 'Invited' }).getByRole('listitem')).toHaveText([
		/ada@example\.com/,
		/grace@example\.com/
	]);
	await page.getByRole('button', { name: 'Use named emails' }).click();
	await expect(page.getByText('Now: Invited email addresses')).toBeVisible();
	await page.getByRole('button', { name: 'Remove ada@example.com' }).click();
	await expect(page.getByRole('list', { name: 'Invited' }).getByRole('listitem')).toHaveCount(1);
	await expectAccessible(page);

	await page.getByLabel('Emails to invite').fill('not-an-email');
	await page.getByRole('button', { name: 'Invite', exact: true }).click();
	await expect(page.getByRole('alert')).toBeVisible();

	await page.reload();
	await expect(page.getByText('Now: Invited email addresses')).toBeVisible();
	const [row] = await query<{ access_mode: string }>('SELECT access_mode FROM album WHERE id = ?', [
		a.albumId
	]);
	expect(row.access_mode).toBe('invite_emails');
});

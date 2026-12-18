import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { E2E } from './env.ts';
import {
	apiToken,
	createAccount,
	expectAccessible,
	query,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { makePhoto } from './photos.ts';
import { client, sendAll, type Client } from './upload-api.ts';

// Branding and emailing gallery links (step 14).

test.beforeEach(() => resetRateLimits());

type Album = { api: Client; email: string; albumId: string; path: string; token: string };

async function album(page: Page, request: APIRequestContext, publish = true): Promise<Album> {
	const account = await createAccount('Wren Studio');
	const token = await apiToken(account.email);
	const api = client(request, token);
	const res = await api.post('/albums', { title: 'Ivy & June', shootDate: '2026-06-14' });
	const albumId = ((await res.json()) as { album: { id: string } }).album.id;
	const photo = await makePhoto(page, 'BR_1.jpg', { width: 1200, height: 800, gps: false });
	const up = await sendAll(api, albumId, photo, photo, { width: 1200, height: 800 });
	await api.post(`/albums/${albumId}/uploads/${up.photoId}/complete`);
	let path = '';
	if (publish) {
		const published = await api.post(`/albums/${albumId}/publish`);
		path = ((await published.json()) as { galleryPath: string }).galleryPath;
	}
	return { api, email: account.email, albumId, path, token };
}

/** A small logo file, drawn by the browser. */
async function logoFile(page: Page, width = 400, height = 160) {
	return (await makePhoto(page, 'logo.jpg', { width, height, gps: false, hue: 20 })).buffer;
}

async function putLogo(request: APIRequestContext, token: string, body: Buffer, type: string) {
	return request.put('/api/v1/me/logo', {
		headers: { authorization: `Bearer ${token}`, 'content-type': type },
		data: body
	});
}

type MailpitMessage = {
	ID: string;
	From: { Name: string; Address: string };
	ReplyTo: { Address: string }[];
	Subject: string;
	HTML: string;
	Text: string;
};

/** Every email Mailpit holds for an address, newest first, in full. */
async function mailTo(address: string, count = 1): Promise<MailpitMessage[]> {
	let ids: string[] = [];
	await expect
		.poll(
			async () => {
				const res = await fetch(
					`${E2E.mailpitUrl}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`
				);
				ids = ((await res.json()) as { messages: { ID: string }[] }).messages.map((m) => m.ID);
				return ids.length;
			},
			{ message: `email to ${address}`, timeout: 15_000 }
		)
		.toBeGreaterThanOrEqual(count);
	return Promise.all(
		ids.map(
			async (id) =>
				(await (await fetch(`${E2E.mailpitUrl}/api/v1/message/${id}`)).json()) as MailpitMessage
		)
	);
}

const unique = (name: string) =>
	`${name}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}@example.com`;

test('branding API: address change keeps old links; logos are checked, public and replaced', async ({
	page,
	request
}) => {
	const a = await album(page, request);
	const patch = await a.api.patch('/me/branding', {
		businessName: 'Wren & Co',
		slug: `wren-${Date.now()}`,
		brandColour: '#2F5D50'
	});
	expect(patch.status()).toBe(200);
	const { branding } = (await patch.json()) as {
		branding: { slug: string; brandColour: string; businessName: string };
	};
	expect(branding).toMatchObject({ businessName: 'Wren & Co', brandColour: '#2f5d50' });

	// The old address redirects to the new one.
	await page.goto(a.path);
	await expect(page).toHaveURL(new RegExp(`/${branding.slug}/ivy-and-june-`));

	const other = await album(page, request);
	const taken = await other.api.patch('/me/branding', { slug: branding.slug });
	expect(taken.status()).toBe(409);
	expect((await other.api.patch('/me/branding', { slug: 'dashboard' })).status()).toBe(400);

	// Not images: refused, whatever they claim to be. (An SVG with no size cannot be drawn.)
	const svg = Buffer.from(
		'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
	);
	expect((await putLogo(request, a.token, svg, 'image/svg+xml')).status()).toBe(422);
	expect((await putLogo(request, a.token, svg, 'image/png')).status()).toBe(422);
	expect((await putLogo(request, a.token, svg, 'text/html')).status()).toBe(415);

	const first = await putLogo(request, a.token, await logoFile(page), 'image/jpeg');
	expect(first.status()).toBe(200);
	const logo = ((await first.json()) as { branding: { logo: { url: string; width: number } } })
		.branding.logo;
	expect(logo).toMatchObject({
		width: 400,
		url: expect.stringMatching(/^\/brand\/[0-9a-z]{25}\/logo-[0-9a-z]{16}\.jpg$/)
	});
	const served = await page.request.get(logo.url);
	expect(served.status()).toBe(200);
	expect(served.headers()).toMatchObject({
		'content-type': 'image/jpeg',
		'cache-control': 'public, max-age=31536000, immutable',
		'x-content-type-options': 'nosniff'
	});

	const second = await putLogo(request, a.token, await logoFile(page, 300, 300), 'image/jpeg');
	const newUrl = ((await second.json()) as { branding: { logo: { url: string } } }).branding.logo
		.url;
	expect(newUrl).not.toBe(logo.url);
	expect((await page.request.get(logo.url)).status()).toBe(404);
	expect((await a.api.delete('/me/logo')).status()).toBe(204);
	expect((await page.request.get(newUrl)).status()).toBe(404);
	expect((await page.request.get('/brand/../../etc/passwd')).status()).toBe(404);

	// An SVG is drawn into a PNG: only the PNG is stored and served, never the SVG.
	const svgLogo = (body: string) =>
		Buffer.from(
			`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 50"><script>alert(1)</script>${body}</svg>`
		);
	const drawn = await putLogo(
		request,
		a.token,
		svgLogo('<circle cx="25" cy="25" r="20"/>'),
		'image/svg+xml'
	);
	expect(drawn.status()).toBe(200);
	const drawnLogo = (
		(await drawn.json()) as {
			branding: { logo: { url: string; width: number; height: number } };
		}
	).branding.logo;
	expect(drawnLogo).toMatchObject({
		width: 800,
		height: 200,
		url: expect.stringMatching(/\.png$/)
	});
	const servedSvg = await page.request.get(drawnLogo.url);
	expect(servedSvg.headers()['content-type']).toBe('image/png');
	expect((await servedSvg.body()).subarray(1, 4).toString()).toBe('PNG');
	const linked = await putLogo(
		request,
		a.token,
		svgLogo('<image href="https://evil.example/x.png"/>'),
		'image/svg+xml'
	);
	expect(linked.status()).toBe(422);
	expect(await linked.json()).toMatchObject({ error: 'rejected_file', reason: 'svg_links' });
});

test('the branding page changes what clients see on galleries and locked pages', async ({
	page,
	request
}) => {
	const a = await album(page, request);
	await a.api.put(`/albums/${a.albumId}/access`, { mode: 'password', password: 'garden party' });
	await signInWithCode(page, a.email);
	await page.getByRole('button', { name: 'Account' }).click();
	await page.getByRole('link', { name: 'Branding' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Branding' })).toBeVisible();
	await expectAccessible(page);

	await page.getByLabel('Business name').fill('Wren Photography');
	await page.getByLabel('Brand colour', { exact: true }).fill('#2f5d50');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
	await expect(page.locator('header .brand')).toHaveText('Wren Photography');

	await page.getByLabel('Upload logo').setInputFiles({
		name: 'logo.jpg',
		mimeType: 'image/jpeg',
		buffer: await logoFile(page, 1600, 400)
	});
	await expect(page.getByRole('status').filter({ hasText: 'Logo saved.' })).toBeVisible();
	await expect(page.getByAltText('Your logo on white')).toBeVisible();
	const [row] = await query<{ logo_key: string; logo_width: number; logo_height: number }>(
		'SELECT logo_key, logo_width, logo_height FROM photographer p JOIN user u ON u.id = p.user_id WHERE u.email = ?',
		[a.email]
	);
	expect(row.logo_key).toMatch(/\/brand\/logo-[0-9a-z]{16}\.(webp|png)$/); // resized in the browser
	expect([row.logo_width, row.logo_height]).toEqual([800, 200]);
	await expectAccessible(page);

	// A client's locked page: logo, and the button in the brand colour.
	const visitor = await (
		await page.context().browser()!.newContext({ baseURL: E2E.origin })
	).newPage();
	await visitor.goto(a.path);
	await expect(visitor.getByAltText('Wren Photography')).toBeVisible();
	await expect(visitor.getByRole('button', { name: 'Open gallery' })).toHaveCSS(
		'background-color',
		'rgb(47, 93, 80)'
	);
	await visitor.getByLabel('Password').fill('garden party');
	await visitor.getByRole('button', { name: 'Open gallery' }).click();
	await expect(visitor.locator('header').getByAltText('Wren Photography')).toBeVisible();
	await expect(visitor.getByText('Photography by Wren Photography')).toBeVisible();
	// No icon of their own yet: the Delightbox icon.
	await expect(visitor.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveCount(1);

	// Their own browser icon replaces it on their galleries, and only there.
	await page.getByLabel('Upload icon').setInputFiles({
		name: 'icon.jpg',
		mimeType: 'image/jpeg',
		buffer: await logoFile(page, 400, 400)
	});
	await expect(page.getByRole('status').filter({ hasText: 'Icon saved.' })).toBeVisible();
	await expect(page.getByAltText('Your browser icon')).toBeVisible();
	await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveCount(1);
	await visitor.reload();
	const icon = visitor.locator('link[rel="icon"]');
	await expect(icon).toHaveCount(1);
	const served = await visitor.request.get((await icon.getAttribute('href'))!);
	expect(served.headers()['content-type']).toBe('image/png');
	expect(served.headers()['cache-control']).toContain('immutable');
	await page.getByRole('button', { name: 'Remove icon' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Icon removed.' })).toBeVisible();
	expect((await visitor.request.get((await icon.getAttribute('href'))!)).status()).toBe(404);
	await visitor.context().close();
});

test('send a gallery by email from the album page', async ({ page, request }) => {
	const a = await album(page, request);
	await a.api.patch('/me/branding', { brandColour: '#f2d16b' });
	const [ada, grace] = [unique('ada'), unique('grace')];
	await signInWithCode(page, a.email);
	await page.goto(`/albums/${a.albumId}`);
	await page.getByRole('button', { name: 'Send by email' }).click();
	const dialog = page.getByRole('dialog', { name: 'Send by email' });
	await expect(dialog.getByRole('figure', { name: 'Email preview' })).toContainText(
		'Your photos from Wren Studio are ready'
	);
	await expectAccessible(page);

	await dialog.getByLabel('To').fill(`${ada}, not-an-email`);
	await dialog.getByRole('button', { name: /^Send to 2 people/ }).click();
	await expect(dialog.getByText(/not-an-email: Not an email address/)).toBeVisible();

	await dialog.getByLabel('To').fill(`${ada}\n${grace.toUpperCase()}`);
	await dialog.getByLabel('Message').fill('Hello from {studio}!\n\nEnjoy {album} ({date}).');
	await dialog.getByRole('button', { name: /^Send to 2 people/ }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Sending to 2 people.' })).toBeVisible();
	await page.getByText('Sent to 2 people').click();
	await expect(page.getByText(grace)).toBeVisible();

	const [mail] = await mailTo(ada);
	expect(mail.From).toEqual({ Name: 'Wren Studio via Delightbox', Address: expect.any(String) });
	expect(mail.ReplyTo.map((r) => r.Address)).toEqual([a.email]);
	expect(mail.Subject).toBe('Your photos from Wren Studio are ready');
	expect(mail.Text).toContain('Hello from Wren Studio!');
	expect(mail.Text).toContain('Enjoy Ivy & June (14 June 2026).');
	expect(mail.Text).toContain(`Open gallery: ${E2E.origin}${a.path}`);
	expect(mail.HTML).toContain('background:#f2d16b;color:#161616');
	expect(await mailTo(grace)).toHaveLength(1);
});

test('what each access mode puts in the email', async ({ page, request }) => {
	const a = await album(page, request);
	const send = (body: object) => a.api.post(`/albums/${a.albumId}/send`, body);

	const pin = (
		(await (await a.api.put(`/albums/${a.albumId}/access`, { mode: 'pin' })).json()) as {
			pin: string;
		}
	).pin;
	const pinGuest = unique('pin');
	expect((await send({ recipients: [pinGuest] })).status()).toBe(202);
	const [pinMail] = await mailTo(pinGuest);
	expect(pinMail.Text).not.toContain(pin);
	expect(pinMail.Text).toContain('You will need the PIN Wren Studio gives you');

	await a.api.put(`/albums/${a.albumId}/access`, { mode: 'invite_emails' });
	const guest = unique('guest');
	expect((await send({ recipients: [guest] })).status()).toBe(202);
	const invites = (await (await a.api.get(`/albums/${a.albumId}/invites`)).json()) as {
		invites: { email: string }[];
	};
	expect(invites.invites.map((i) => i.email)).toContain(guest);

	const first = await a.api.put(`/albums/${a.albumId}/access`, { mode: 'invite_link' });
	const oldLink = ((await first.json()) as { inviteLink: string }).inviteLink;
	const refused = await send({ recipients: [unique('link')] });
	expect(refused.status()).toBe(409);
	expect(await refused.json()).toMatchObject({ error: 'invite_link_needed' });
	const linkGuest = unique('link');
	expect((await send({ recipients: [linkGuest], newInviteLink: true })).status()).toBe(202);
	const [linkMail] = await mailTo(linkGuest);
	const sentLink = /Open gallery: (\S+)/.exec(linkMail.Text)![1];
	expect(sentLink).toMatch(/\/i\/[0-9a-z]{32}$/);
	expect(sentLink).not.toBe(oldLink);
	expect((await page.goto(oldLink))?.status()).toBe(404);
	await page.goto(sentLink);
	await expect(page.getByRole('heading', { level: 1, name: 'Ivy & June' })).toBeVisible();
});

test('sending needs a published album, stays within the daily cap and is private', async ({
	page,
	request
}) => {
	const draft = await album(page, request, false);
	const notPublished = await draft.api.post(`/albums/${draft.albumId}/send`, {
		recipients: [unique('x')]
	});
	expect(notPublished.status()).toBe(409);
	expect(await notPublished.json()).toMatchObject({ error: 'not_published' });

	const a = await album(page, request);
	const other = client(request, await apiToken((await createAccount('Elsewhere')).email));
	expect(
		(await other.post(`/albums/${a.albumId}/send`, { recipients: [unique('x')] })).status()
	).toBe(404);
	expect((await other.get(`/albums/${a.albumId}/sent`)).status()).toBe(404);
	expect(
		(
			await a.api.post(`/albums/${a.albumId}/send`, {
				recipients: new Array(51).fill('a@example.com')
			})
		).status()
	).toBe(400);

	// 199 sent in the last day: two more would pass 200.
	const [{ photographer_id }] = await query<{ photographer_id: string }>(
		'SELECT photographer_id FROM album WHERE id = ?',
		[a.albumId]
	);
	const rows = Array.from({ length: 199 }, (_, i) => [
		`cap${String(i).padStart(3, '0')}${a.albumId}`.slice(0, 25),
		photographer_id,
		a.albumId,
		`old${i}@example.com`
	]);
	await query(
		'INSERT INTO gallery_email (id, photographer_id, album_id, email, created_at) VALUES ' +
			rows.map(() => '(?, ?, ?, ?, NOW(3))').join(', '),
		rows.flat()
	);
	const capped = await a.api.post(`/albums/${a.albumId}/send`, {
		recipients: [unique('y'), unique('z')]
	});
	expect(capped.status()).toBe(409);
	expect(await capped.json()).toMatchObject({ error: 'daily_send_limit' });
	expect(
		(await a.api.post(`/albums/${a.albumId}/send`, { recipients: [unique('w')] })).status()
	).toBe(202);
	const sent = (await (await a.api.get(`/albums/${a.albumId}/sent`)).json()) as { sent: unknown[] };
	expect(sent.sent).toHaveLength(200);
});

import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { E2E } from './env.ts';
import {
	apiToken,
	createAccount,
	expectAccessible,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { makePhoto } from './photos.ts';
import { client, sendAll, type Client } from './upload-api.ts';

// Favourites (step 16): clients heart photos (a name first, unless invited by email), see only
// their picks, and keep them across visits; the photographer sees each list and exports it.

test.beforeEach(() => resetRateLimits());

type Album = { api: Client; email: string; albumId: string; key: string; path: string };

async function publishedAlbum(page: Page, request: APIRequestContext): Promise<Album> {
	const account = await createAccount('Fern Studio');
	const api = client(request, await apiToken(account.email));
	const res = await api.post('/albums', { title: 'Rosa & Theo' });
	const albumId = ((await res.json()) as { album: { id: string } }).album.id;
	for (const name of ['FV_1.jpg', 'FV_2.jpg', 'FV_3.jpg']) {
		const photo = await makePhoto(page, name, { width: 1200, height: 800, gps: false });
		const up = await sendAll(api, albumId, photo, photo, { width: 1200, height: 800 });
		await api.post(`/albums/${albumId}/uploads/${up.photoId}/complete`);
	}
	const published = await api.post(`/albums/${albumId}/publish`);
	const { galleryPath } = (await published.json()) as { galleryPath: string };
	return { api, email: account.email, albumId, key: galleryPath.slice(-8), path: galleryPath };
}

async function clientPage(browser: Browser) {
	const context = await browser.newContext({ baseURL: E2E.origin });
	return context.newPage();
}

const heart = (page: Page, filename: string) =>
	page.getByRole('button', { name: `Favourite ${filename}`, exact: true });

test('a client hearts photos under a name, filters to them, and keeps them', async ({
	page,
	request,
	browser
}) => {
	const a = await publishedAlbum(page, request);
	const client = await clientPage(browser);
	await client.goto(a.path);

	await heart(client, 'FV_2.jpg').click();
	const dialog = client.getByRole('dialog', { name: 'Save your favourites' });
	await expect(dialog).toBeVisible();
	await expectAccessible(client);
	await dialog.getByRole('button', { name: 'Save favourite' }).click();
	await expect(dialog.getByRole('alert')).toHaveText('Please enter your name.');
	await dialog.getByLabel('Your name').fill('Ann Smith');
	await dialog.getByRole('button', { name: 'Save favourite' }).click();
	await expect(dialog).toBeHidden();
	await expect(heart(client, 'FV_2.jpg')).toHaveAttribute('aria-pressed', 'true');

	// No name needed again; the viewer has a heart too.
	await client.getByRole('button', { name: 'Open FV_3.jpg' }).click();
	const viewer = client.getByRole('dialog', { name: 'FV_3.jpg' });
	await viewer.getByRole('button', { name: 'Favourite FV_3.jpg' }).click();
	await expect(viewer.getByRole('button', { name: 'Favourite FV_3.jpg' })).toHaveAttribute(
		'aria-pressed',
		'true'
	);
	await viewer.getByRole('button', { name: 'Close' }).click();

	await client.getByRole('button', { name: 'Favourites (2)' }).click();
	await expect(client.getByRole('button', { name: /^Open / })).toHaveCount(2);
	await expect(client.getByRole('button', { name: 'Open FV_1.jpg' })).toHaveCount(0);
	await client.getByRole('button', { name: 'Show all photos' }).click();
	await expect(client.getByRole('button', { name: /^Open / })).toHaveCount(3);

	// Saved: a reload shows the same hearts. Another browser has its own (empty) list.
	await client.reload();
	await expect(heart(client, 'FV_2.jpg')).toHaveAttribute('aria-pressed', 'true');
	await expect(heart(client, 'FV_1.jpg')).toHaveAttribute('aria-pressed', 'false');
	await heart(client, 'FV_3.jpg').click();
	await expect(client.getByRole('button', { name: 'Favourites (1)' })).toBeVisible();
	const other = await clientPage(browser);
	await other.goto(a.path);
	await expect(other.getByRole('button', { name: 'Favourites (0)' })).toBeVisible();

	// The photographer sees Ann's list, copies the file names and downloads the CSV.
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], {
		origin: E2E.origin
	});
	await signInWithCode(page, a.email);
	await page.goto(`/albums/${a.albumId}`);
	const panel = page.getByRole('region', { name: 'Favourites' });
	await expect(panel.getByText('Ann Smith', { exact: true })).toBeVisible();
	await expect(panel.getByText(/^1 photo ·/)).toBeVisible();
	await panel.getByRole('button', { name: "Copy file names from Ann Smith's favourites" }).click();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('FV_2.jpg');
	const href = await panel
		.getByRole('link', { name: "Download CSV of Ann Smith's favourites" })
		.getAttribute('href');
	const csv = await page.request.get(href!);
	expect(csv.headers()['content-type']).toContain('text/csv');
	expect(csv.headers()['content-disposition']).toContain('rosa-and-theo-favourites-ann-smith.csv');
	expect(await csv.text()).toBe('Filename,Folder\r\nFV_2.jpg,\r\n');
	await expectAccessible(page);

	// The CSV is the photographer's alone.
	expect((await other.request.get(href!)).status()).toBe(401);

	await panel.getByRole('button', { name: "Remove Ann Smith's favourites" }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Remove list' }).click();
	await expect(panel.getByText('No favourites yet.', { exact: false })).toBeVisible();
	await client.reload();
	await expect(client.getByRole('button', { name: 'Favourites (0)' })).toBeVisible();
});

test('the favourites API: names, other albums, and albums with favourites off', async ({
	page,
	request,
	playwright
}) => {
	const a = await publishedAlbum(page, request);
	const b = await publishedAlbum(page, request);
	const api = await playwright.request.newContext({
		baseURL: E2E.origin,
		extraHTTPHeaders: { origin: E2E.origin }
	});
	const photos = async (album: Album) =>
		(
			(await (await api.get(`/api/v1/galleries/${album.key}/photos`)).json()) as {
				photos: { id: string }[];
			}
		).photos.map((p) => p.id);
	const [first, second] = await photos(a);
	const [theirs] = await photos(b);
	const url = (photoId: string, album = a) =>
		`/api/v1/galleries/${album.key}/favourites/${photoId}`;

	expect(await (await api.get(`/api/v1/galleries/${a.key}/favourites`)).json()).toEqual({
		favourites: { name: null, photoIds: [], needsName: true }
	});
	const noName = await api.put(url(first));
	expect(noName.status()).toBe(400);
	expect(await noName.json()).toMatchObject({ error: 'name_needed' });

	// Another album's photo is not in this one.
	expect((await api.put(url(theirs), { data: { name: 'Mo' } })).status()).toBe(404);

	const added = await api.put(url(first), { data: { name: 'Mo' } });
	expect(added.status()).toBe(200);
	expect(added.headers()['set-cookie']).toMatch(/favourites_[0-9a-z]{8}=.*HttpOnly/i);
	expect(await (await api.put(url(second))).json()).toEqual({
		favourites: { name: 'Mo', photoIds: [first, second] }
	});
	// The cookie is for this album only.
	expect(
		(await (await api.get(`/api/v1/galleries/${b.key}/favourites`)).json()) as object
	).toMatchObject({ favourites: { photoIds: [], needsName: true } });

	expect(
		await (
			await api.patch(`/api/v1/galleries/${a.key}/favourites`, { data: { name: 'Mo B' } })
		).json()
	).toMatchObject({ favourites: { name: 'Mo B' } });
	expect(await (await api.delete(url(first))).json()).toEqual({
		favourites: { name: 'Mo B', photoIds: [second] }
	});

	// Off: refused, and no hearts on the page.
	await a.api.patch(`/albums/${a.albumId}`, { favouritesEnabled: false });
	expect((await api.put(url(second))).status()).toBe(403);
	expect(await (await api.get(`/api/v1/galleries/${a.key}/favourites`)).json()).toEqual({
		favourites: null
	});
	await page.goto(a.path);
	await expect(page.getByRole('button', { name: /^Open / })).toHaveCount(3);
	await expect(page.getByRole('button', { name: /^Favourite/ })).toHaveCount(0);

	// The photographer's API.
	const lists = (await (await b.api.get(`/albums/${a.albumId}/favourites`)).json()) as object;
	expect(lists).toMatchObject({ error: 'not_found' });
	const own = (await (await a.api.get(`/albums/${a.albumId}/favourites`)).json()) as {
		lists: { who: string; photos: { filename: string }[] }[];
	};
	expect(own.lists.map((l) => [l.who, l.photos.map((p) => p.filename)])).toEqual([
		['Mo B', ['FV_2.jpg']]
	]);
	await api.dispose();
});

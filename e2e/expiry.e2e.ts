import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { addMonths, longDate, ukToday } from '../src/lib/expiry.ts';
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

// Album expiry (step 20). The photographer picks the last day a gallery opens; after it, the
// gallery and everything a client can reach through it stop, until a later date reopens it.

test.beforeEach(() => resetRateLimits());

type Album = { api: Client; email: string; albumId: string; key: string; path: string };

async function publishedAlbum(page: Page, request: APIRequestContext): Promise<Album> {
	const account = await createAccount('Hazel Studio');
	const api = client(request, await apiToken(account.email));
	const res = await api.post('/albums', { title: 'Short lived' });
	const albumId = ((await res.json()) as { album: { id: string } }).album.id;
	const photo = await makePhoto(page, 'Leaf.jpg', { width: 1200, height: 800, gps: false });
	const up = await sendAll(api, albumId, photo, photo, { width: 1200, height: 800 });
	await api.post(`/albums/${albumId}/uploads/${up.photoId}/complete`);
	const published = await api.post(`/albums/${albumId}/publish`);
	const { galleryPath } = (await published.json()) as { galleryPath: string };
	return { api, email: account.email, albumId, key: galleryPath.slice(-8), path: galleryPath };
}

test('set an expiry date in the editor, and it shows on the album and dashboard', async ({
	page,
	request
}) => {
	const a = await publishedAlbum(page, request);
	await signInWithCode(page, a.email);
	await page.goto(`/albums/${a.albumId}/design?step=actions`);
	const expiry = page.getByRole('group', { name: 'Expiry' });
	await expect(expiry.getByText('The gallery stays open')).toBeVisible();
	await expiry.getByLabel('On a date').check();
	await expiry.getByRole('button', { name: '1 year' }).click();
	const lastDay = addMonths(ukToday(), 12);
	await expect(expiry.getByRole('status')).toContainText(`until the end of ${longDate(lastDay)}`);
	await expectAccessible(page);

	const got = (await (await a.api.get(`/albums/${a.albumId}`)).json()) as {
		album: { expiresOn: string; expiresAt: string };
	};
	expect(got.album.expiresOn).toBe(lastDay);

	// A day in the past is refused by the API.
	const past = await a.api.patch(`/albums/${a.albumId}`, { expiresOn: '2020-01-01' });
	expect(past.status()).toBe(400);

	await page.goto('/dashboard');
	await expect(page.getByText(/Shared · Expires/)).toBeVisible();
});

test('an expired gallery closes everywhere, and a later date reopens it', async ({
	page,
	request
}) => {
	const a = await publishedAlbum(page, request);
	const photos = (await (await request.get(`/api/v1/galleries/${a.key}/photos`)).json()) as {
		photos: { id: string }[];
	};
	const [photoId] = photos.photos.map((p) => p.id);

	// Expired yesterday (the API only takes dates from today, so set it directly).
	await query('UPDATE album SET expires_at = ? WHERE id = ?', [
		new Date(Date.now() - 60_000),
		a.albumId
	]);

	expect((await page.goto(a.path))!.status()).toBe(404);
	for (const url of [
		`/api/v1/galleries/${a.key}`,
		`/api/v1/galleries/${a.key}/photos`,
		`/api/v1/galleries/${a.key}/photos/${photoId}/download`,
		`/api/v1/galleries/${a.key}/zip`,
		`/api/v1/galleries/${a.key}/favourites`
	]) {
		const res = await request.get(url, { maxRedirects: 0 });
		expect(res.status(), url).toBe(404);
	}
	const fav = await request.put(`/api/v1/galleries/${a.key}/favourites/${photoId}`, {
		data: { name: 'Ann' }
	});
	expect(fav.status()).toBe(404);

	// Its link cannot be emailed while it is expired.
	const send = await a.api.post(`/albums/${a.albumId}/send`, { recipients: ['x@hazel.test'] });
	expect(send.status()).toBe(409);
	expect(await send.json()).toMatchObject({ error: 'expired' });

	// The photographer sees it as expired, with the day it will be deleted.
	await signInWithCode(page, a.email);
	await page.goto('/dashboard');
	await expect(page.getByText(/Shared · Expired/)).toBeVisible();
	await page.goto(`/albums/${a.albumId}`);
	const expiry = page.getByRole('group', { name: 'Expiry' });
	await expect(expiry.getByText('Expired.')).toBeVisible();
	await expect(expiry).toContainText('deleted for good on');
	await expectAccessible(page);

	// Reopen it.
	await expiry.getByRole('button', { name: '3 months' }).click();
	await expect(expiry.getByRole('status')).toContainText('Saved');
	expect((await page.request.get(a.path)).status()).toBe(200);
	expect((await request.get(`/api/v1/galleries/${a.key}/photos`)).status()).toBe(200);
});

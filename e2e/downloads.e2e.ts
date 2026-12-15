import { readFile } from 'node:fs/promises';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { apiToken, createAccount, expectAccessible, resetRateLimits } from './helpers.ts';
import { makePhoto, type TestPhoto } from './photos.ts';
import { client, sendAll, type Client } from './upload-api.ts';

// Single downloads (step 17): a client saves an original under its own name when the album's
// downloads are free; off means no button and a refusal; the gallery's access rules apply.

test.beforeEach(() => resetRateLimits());

type Album = { api: Client; albumId: string; key: string; path: string; photo: TestPhoto };

async function publishedAlbum(page: Page, request: APIRequestContext, title: string) {
	const account = await createAccount('Birch Studio');
	const api = client(request, await apiToken(account.email));
	const res = await api.post('/albums', { title });
	const albumId = ((await res.json()) as { album: { id: string } }).album.id;
	const photo = await makePhoto(page, 'Zoë 1.jpg', { width: 1200, height: 800, gps: false });
	const up = await sendAll(api, albumId, photo, photo, { width: 1200, height: 800 });
	await api.post(`/albums/${albumId}/uploads/${up.photoId}/complete`);
	const published = await api.post(`/albums/${albumId}/publish`);
	const { galleryPath } = (await published.json()) as { galleryPath: string };
	return { api, albumId, key: galleryPath.slice(-8), path: galleryPath, photo } satisfies Album;
}

const photoIds = async (request: APIRequestContext, key: string) =>
	(
		(await (await request.get(`/api/v1/galleries/${key}/photos`)).json()) as {
			photos: { id: string }[];
		}
	).photos.map((p) => p.id);

test('a client downloads an original from the viewer, under its own name', async ({
	page,
	request
}) => {
	const a = await publishedAlbum(page, request, 'Download day');
	await page.goto(a.path);
	await page.getByRole('button', { name: 'Open Zoë 1.jpg' }).click();
	const viewer = page.getByRole('dialog', { name: 'Zoë 1.jpg' });
	await expectAccessible(page);
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		viewer.getByRole('link', { name: 'Download Zoë 1.jpg' }).click()
	]);
	expect(download.suggestedFilename()).toBe('Zoë 1.jpg');
	const saved = await readFile(await download.path());
	expect(saved.equals(a.photo.buffer)).toBe(true);

	// The API: a redirect to a short-lived storage link, never cached.
	const [id] = await photoIds(request, a.key);
	const res = await request.get(`/api/v1/galleries/${a.key}/photos/${id}/download`, {
		maxRedirects: 0
	});
	expect(res.status()).toBe(302);
	expect(res.headers()['cache-control']).toBe('private, no-store');
	const location = new URL(res.headers()['location']);
	expect(location.searchParams.get('X-Amz-Expires')).toBe('900');
	expect(location.searchParams.get('response-content-disposition')).toContain('attachment');
});

test('downloads off, locked albums and other albums are refused', async ({ page, request }) => {
	const a = await publishedAlbum(page, request, 'No downloads');
	const b = await publishedAlbum(page, request, 'Someone else');
	const [ours] = await photoIds(request, a.key);
	const [theirs] = await photoIds(request, b.key);
	const url = (photoId: string, key = a.key) =>
		`/api/v1/galleries/${key}/photos/${photoId}/download`;
	const get = (u: string) => request.get(u, { maxRedirects: 0 });

	// Another album's photo is not in this one.
	expect((await get(url(theirs))).status()).toBe(404);

	await a.api.patch(`/albums/${a.albumId}`, { downloadMode: 'off' });
	const off = await get(url(ours));
	expect(off.status()).toBe(403);
	expect(await off.json()).toMatchObject({ error: 'downloads_off' });
	await page.goto(a.path);
	await page.getByRole('button', { name: 'Open Zoë 1.jpg' }).click();
	await expect(page.getByRole('dialog', { name: 'Zoë 1.jpg' })).toBeVisible();
	await expect(page.getByRole('link', { name: /^Download/ })).toHaveCount(0);

	// A PIN album: nothing until it is unlocked.
	await a.api.patch(`/albums/${a.albumId}`, { downloadMode: 'free' });
	const pin = await a.api.put(`/albums/${a.albumId}/access`, { mode: 'pin' });
	expect(pin.status()).toBe(200);
	const locked = await get(url(ours));
	expect(locked.status()).toBe(401);
	expect(await locked.json()).toMatchObject({ error: 'locked', mode: 'pin' });
});

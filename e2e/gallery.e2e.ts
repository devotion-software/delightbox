import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
	apiToken,
	createAccount,
	expectAccessible,
	expectNoSideways,
	query,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { client, newAlbum, uploadPhotos } from './upload-api.ts';

// Client galleries: the public API and the plain gallery page (step 9). No sign-in.

type Gallery = {
	key: string;
	path: string;
	title: string;
	studio: { name: string; slug: string };
	folders: { id: string; name: string }[];
	photoCount: number;
	cover: { thumbUrl: string; previewUrl: string; photoId: string } | null;
};
type PhotoPage = {
	photos: {
		id: string;
		filename: string;
		folderId: string | null;
		thumbUrl: string;
		previewUrl: string;
	}[];
	nextCursor: string | null;
	linksExpireAt: string;
};

/** A published album: two loose photos and one in a folder, plus an empty folder. */
async function publishedAlbum(page: Page, request: APIRequestContext) {
	const account = await createAccount('Saltmarsh Photography');
	const api = client(request, await apiToken(account.email));
	const albumId = await newAlbum(api, 'Ada & Grace');
	const folder = (await (
		await api.post(`/albums/${albumId}/folders`, { name: 'Ceremony' })
	).json()) as {
		folder: { id: string };
	};
	await api.post(`/albums/${albumId}/folders`, { name: 'Empty' });
	const loose = await uploadPhotos(page, api, albumId, ['AG_01.jpg', 'AG_02.jpg']);
	const [inFolder] = await uploadPhotos(page, api, albumId, ['AG_03.jpg'], {
		folderId: folder.folder.id
	});
	await query(`UPDATE album SET status = 'published', published_at = NOW(3) WHERE id = ?`, [
		albumId
	]);
	const [row] = await query<{ url_key: string; slug: string; studio: string }>(
		'SELECT a.url_key, a.slug, p.slug AS studio FROM album a JOIN photographer p ON p.id = a.photographer_id WHERE a.id = ?',
		[albumId]
	);
	return {
		...account,
		api,
		albumId,
		key: row.url_key,
		path: `/${row.studio}/${row.slug}-${row.url_key}`,
		loose,
		inFolder
	};
}

test.beforeEach(resetRateLimits);

test('the gallery API serves a published album and its photos, without signing in', async ({
	page,
	request
}) => {
	const a = await publishedAlbum(page, request);

	const res = await request.get(`/api/v1/galleries/${a.key}`);
	expect(res.status()).toBe(200);
	expect(res.headers()['cache-control']).toBe('private, no-store');
	expect(res.headers()['x-robots-tag']).toBe('noindex');
	const text = await res.text();
	expect(text).not.toMatch(/hash|photographerId|albumId|token|original/i);
	const gallery = JSON.parse(text) as Gallery;
	expect(gallery).toMatchObject({
		key: a.key,
		path: a.path,
		title: 'Ada & Grace',
		studio: { name: 'Saltmarsh Photography' },
		photoCount: 3
	});
	// Only folders with photos.
	expect(gallery.folders.map((f) => f.name)).toEqual(['Ceremony']);
	expect(gallery.cover?.photoId).toBe(a.loose[0]);
	expect((await fetch(gallery.cover!.previewUrl)).status).toBe(200);

	const photosRes = await request.get(`/api/v1/galleries/${a.key}/photos`);
	const body = await photosRes.text();
	expect(body).not.toContain('original');
	const photos = JSON.parse(body) as PhotoPage;
	expect(photos.photos.map((p) => p.id)).toEqual([...a.loose, a.inFolder]);
	expect(photos.nextCursor).toBeNull();
	expect(Date.parse(photos.linksExpireAt) - Date.now()).toBeGreaterThan(55 * 60_000);
	for (const url of [photos.photos[0].thumbUrl, photos.photos[2].previewUrl]) {
		const img = await fetch(url);
		expect(img.status).toBe(200);
		expect(img.headers.get('content-type')).toBe('image/jpeg');
	}
	// The same links on the next load, so browsers can reuse what they fetched.
	const again = (await (
		await request.get(`/api/v1/galleries/${a.key}/photos`)
	).json()) as PhotoPage;
	expect(again.photos[0].thumbUrl).toBe(photos.photos[0].thumbUrl);

	expect((await request.get(`/api/v1/galleries/${a.key}/photos?cursor=-1`)).status()).toBe(400);
});

test('drafts, deleted, expired and unknown galleries all look missing; protected ones are locked', async ({
	page,
	request
}) => {
	const a = await publishedAlbum(page, request);
	const status = async () => {
		const res = await request.get(`/api/v1/galleries/${a.key}/photos`);
		return [res.status(), (await res.json()) as { error?: string; mode?: string }] as const;
	};
	const missing = [404, { error: 'not_found' }];

	await query(`UPDATE album SET access_mode = 'pin' WHERE id = ?`, [a.albumId]);
	expect(await status()).toEqual([401, { error: 'locked', mode: 'pin' }]);
	await page.goto(a.path);
	await expect(page.getByRole('heading', { name: 'This gallery is protected' })).toBeVisible();
	await expect(page.getByText('Ada & Grace')).toHaveCount(0);
	await query(`UPDATE album SET access_mode = 'share_link' WHERE id = ?`, [a.albumId]);

	await query(`UPDATE album SET expires_at = NOW(3) - INTERVAL 1 MINUTE WHERE id = ?`, [a.albumId]);
	expect(await status()).toEqual(missing);
	await query(`UPDATE album SET expires_at = NULL WHERE id = ?`, [a.albumId]);

	expect((await a.api.delete(`/albums/${a.albumId}`)).status()).toBe(204);
	expect(await status()).toEqual(missing);
	expect((await a.api.post(`/albums/${a.albumId}/restore`)).status()).toBe(200);
	expect((await status())[0]).toBe(200);

	await query(`UPDATE album SET status = 'draft' WHERE id = ?`, [a.albumId]);
	expect(await status()).toEqual(missing);
	expect((await page.goto(a.path))?.status()).toBe(404);

	expect((await request.get('/api/v1/galleries/zzzzzzzz')).status()).toBe(404);
	expect((await request.get('/api/v1/galleries/NOT-A-KEY')).status()).toBe(404);
});

test('guessing gallery keys is rate-limited', async ({ request }) => {
	for (let i = 0; i < 30; i++) {
		expect(
			(await request.get(`/api/v1/galleries/guess${String(i).padStart(3, '0')}`)).status()
		).toBe(404);
	}
	const res = await request.get('/api/v1/galleries/guess999');
	expect(res.status()).toBe(429);
	expect(Number(res.headers()['retry-after'])).toBeGreaterThan(0);
	await resetRateLimits();
});

test('the gallery page shows the photos by folder and opens each one', async ({
	page,
	request
}) => {
	const a = await publishedAlbum(page, request);
	await page.goto(a.path);
	await expect(page.getByRole('heading', { level: 1, name: 'Ada & Grace' })).toBeVisible();
	await expect(page.getByText('Saltmarsh Photography').first()).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Ceremony' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Empty' })).toHaveCount(0);
	const buttons = page.getByRole('button', { name: /^Open AG_/ });
	await expect(buttons).toHaveCount(3);
	// Every thumbnail loads.
	await expect
		.poll(() =>
			page
				.locator('#photos img')
				.evaluateAll((imgs) => imgs.every((i) => (i as HTMLImageElement).naturalWidth > 0))
		)
		.toBe(true);
	await expectAccessible(page);

	await buttons.first().click();
	const viewer = page.getByRole('dialog');
	await expect(viewer.getByRole('img', { name: 'AG_01.jpg' })).toBeVisible();
	await expect(viewer.getByText('1 of 3')).toBeVisible();
	await page.keyboard.press('ArrowRight');
	await expect(viewer.getByRole('img', { name: 'AG_02.jpg' })).toBeVisible();
	await viewer.getByRole('button', { name: 'Previous' }).click();
	await viewer.getByRole('button', { name: 'Previous' }).click();
	await expect(viewer.getByText('3 of 3')).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(viewer).toBeHidden();

	await page.setViewportSize({ width: 375, height: 812 });
	await page.reload();
	await expect(buttons).toHaveCount(3);
	await expectNoSideways(page);
});

test('an old address redirects after the album is renamed; the owner can open the gallery', async ({
	page,
	request
}) => {
	const a = await publishedAlbum(page, request);
	expect(
		(await a.api.patch(`/albums/${a.albumId}`, { title: 'Ada and Grace, Kew' })).status()
	).toBe(200);
	const newPath = a.path.replace(/ada-and-grace-/, 'ada-and-grace-kew-');
	await page.goto(a.path);
	await expect(page).toHaveURL(newPath);
	await expect(page.getByRole('heading', { level: 1, name: 'Ada and Grace, Kew' })).toBeVisible();

	await signInWithCode(page, a.email);
	await page.goto(`/albums/${a.albumId}`);
	await expect(page.getByRole('link', { name: 'Open gallery' })).toHaveAttribute('href', newPath);
});

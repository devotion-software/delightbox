import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import sharp from 'sharp';
import {
	apiToken,
	createAccount,
	expectAccessible,
	expectNoSideways,
	query,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { makePhoto, stored } from './photos.ts';
import { client, sendAll, type Client } from './upload-api.ts';

// Watermarks (step 19). Rule 3: on a watermarked album a client loads only watermarked
// copies. Until the background task has made them, clients get a placeholder, never the clean
// photo; an edit to the watermark makes every copy again.

test.beforeEach(() => resetRateLimits());

type Album = { api: Client; email: string; albumId: string; key: string; path: string };

async function publishedAlbum(page: Page, request: APIRequestContext): Promise<Album> {
	const account = await createAccount('Rowan Studio');
	const api = client(request, await apiToken(account.email));
	const res = await api.post('/albums', { title: 'Marked' });
	const albumId = ((await res.json()) as { album: { id: string } }).album.id;
	for (const name of ['One.jpg', 'Two.jpg']) {
		const photo = await makePhoto(page, name, { width: 1200, height: 800, gps: false });
		const up = await sendAll(api, albumId, photo, photo, { width: 1200, height: 800 });
		await api.post(`/albums/${albumId}/uploads/${up.photoId}/complete`);
	}
	await api.patch(`/albums/${albumId}`, { downloadMode: 'off' });
	const published = await api.post(`/albums/${albumId}/publish`);
	const { galleryPath } = (await published.json()) as { galleryPath: string };
	return { api, email: account.email, albumId, key: galleryPath.slice(-8), path: galleryPath };
}

type ClientPhoto = { id: string; thumbUrl: string; previewUrl: string; waiting: boolean };
const clientPhotos = async (request: APIRequestContext, key: string) =>
	(
		(await (await request.get(`/api/v1/galleries/${key}/photos`)).json()) as {
			photos: ClientPhoto[];
		}
	).photos;

/** Every stored key a client could load, as the database knows them. */
async function cleanKeys(albumId: string) {
	const rows = await query<{ thumb_key: string; preview_key: string; original_key: string }>(
		'SELECT thumb_key, preview_key, original_key FROM photo WHERE album_id = ?',
		[albumId]
	);
	return rows.flatMap((r) => [r.thumb_key, r.preview_key, r.original_key]);
}
const keyOf = (url: string) =>
	decodeURIComponent(new URL(url).pathname).split('/').slice(2).join('/');

/** Waits for the watermark task (every minute) to finish the album. */
async function watermarked(request: APIRequestContext, key: string) {
	await expect
		.poll(async () => (await clientPhotos(request, key)).filter((p) => p.waiting).length, {
			timeout: 150_000,
			intervals: [2_000]
		})
		.toBe(0);
}

test('make a text watermark, apply it in the editor, and clients see only marked copies', async ({
	page,
	request
}) => {
	test.setTimeout(400_000);
	const a = await publishedAlbum(page, request);
	await signInWithCode(page, a.email);

	// Branding: a text watermark, with a sample drawn by the server as the settings change.
	await page.goto('/account/branding');
	const section = page.getByRole('region', { name: 'Watermarks' });
	await section.getByRole('button', { name: 'New watermark' }).click();
	const form = section.getByRole('form', { name: 'New watermark' });
	await form.getByLabel('Name').fill('Proof corner');
	await form.getByLabel('Watermark text').fill('© Rowan Studio');
	await form.getByLabel('Position').selectOption('Bottom right');
	const sample = section.getByTestId('watermark-sample');
	await expect(sample).toBeVisible();
	await expect
		.poll(() => sample.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
		.toBe(1200);
	// A character no font has is refused before saving.
	await form.getByLabel('Watermark text').fill('写真');
	await expect(section.getByText(/This font has no/)).toBeVisible();
	await form.getByLabel('Watermark text').fill('© Rowan Studio');
	await expectAccessible(page);
	await expectNoSideways(page);
	await form.getByRole('button', { name: 'Add watermark' }).click();
	await expect(section.getByRole('listitem').filter({ hasText: 'Proof corner' })).toBeVisible();
	const listed = (await (await a.api.get('/watermarks')).json()) as {
		watermarks: { id: string; version: string }[];
	};
	const [mark] = listed.watermarks;

	// The editor's last step chooses it.
	await page.goto(`/albums/${a.albumId}/design?step=actions`);
	await page.getByLabel('Watermark').selectOption('Proof corner');
	await expect(page.getByText('Clients see only watermarked photos.')).toBeVisible();
	await expect(page.getByText('Saved', { exact: true })).toBeVisible();
	await expectAccessible(page);

	// Straight away: placeholders, never a clean copy, in the API and on the page.
	const clean = await cleanKeys(a.albumId);
	const before = await clientPhotos(request, a.key);
	expect(before.every((p) => p.waiting)).toBe(true);
	for (const p of before) {
		expect(p.thumbUrl).toBe('/watermark-pending.svg');
		expect(p.previewUrl).toBe('/watermark-pending.svg');
	}
	const visitor = await page.context().browser()!.newPage();
	await visitor.goto(a.path);
	await expect(
		visitor.getByRole('button', { name: 'Open One.jpg (being prepared)' })
	).toBeVisible();
	const shown = await visitor
		.locator('img')
		.evaluateAll((imgs) =>
			imgs.map((i) => (i as HTMLImageElement).currentSrc || (i as HTMLImageElement).src)
		);
	for (const src of shown) for (const k of clean) expect(src).not.toContain(k);

	// Once the task has run: watermarked copies only, and the gallery swaps them in by itself.
	await watermarked(request, a.key);
	const after = await clientPhotos(request, a.key);
	for (const p of after) {
		for (const url of [p.thumbUrl, p.previewUrl]) {
			expect(clean).not.toContain(keyOf(url));
			expect(keyOf(url)).toContain(`wm-${mark.version}-`);
		}
	}
	await expect(visitor.getByRole('button', { name: 'Open One.jpg' })).toBeVisible({
		timeout: 30_000
	});

	// The marked preview differs from the clean one where the mark is, and only there.
	const [row] = await query<{ preview_key: string; watermark_preview_key: string }>(
		'SELECT preview_key, watermark_preview_key FROM photo WHERE album_id = ? ORDER BY position LIMIT 1',
		[a.albumId]
	);
	const pixels = async (key: string) =>
		sharp((await stored(key))!)
			.resize(120, 80, { fit: 'fill' })
			.raw()
			.toBuffer();
	const [plain, marked] = [await pixels(row.preview_key), await pixels(row.watermark_preview_key)];
	const diff = (x0: number, y0: number, x1: number, y1: number) => {
		let total = 0;
		for (let y = y0; y < y1; y++)
			for (let x = x0; x < x1; x++)
				for (let c = 0; c < 3; c++) {
					const i = (y * 120 + x) * 3 + c;
					total += Math.abs(plain[i] - marked[i]);
				}
		return total / ((x1 - x0) * (y1 - y0) * 3);
	};
	expect(diff(86, 72, 118, 78)).toBeGreaterThan(3); // bottom right, where the mark is
	expect(diff(0, 0, 40, 30)).toBeLessThan(2); // top left: untouched

	// The album page shows the count.
	await page.goto(`/albums/${a.albumId}`);
	await expect(page.getByText('All 2 photos watermarked.')).toBeVisible();

	// An edit gives a new version: placeholders again until remade, then the new copies.
	const edited = await a.api.patch(`/watermarks/${mark.id}`, { position: 'top-left' });
	const { watermark } = (await edited.json()) as { watermark: { version: string } };
	expect(watermark.version).not.toBe(mark.version);
	expect((await clientPhotos(request, a.key)).every((p) => p.waiting)).toBe(true);
	await watermarked(request, a.key);
	for (const p of await clientPhotos(request, a.key))
		expect(keyOf(p.previewUrl)).toContain(`wm-${watermark.version}-`);

	// In use: deleting is refused, naming the album.
	const refused = await a.api.delete(`/watermarks/${mark.id}`);
	expect(refused.status()).toBe(409);
	expect(await refused.json()).toMatchObject({
		error: 'in_use',
		albums: [{ id: a.albumId, title: 'Marked', deleted: false }]
	});
	await visitor.close();
});

test('watermarks belong to one photographer, and samples are checked', async ({
	page,
	request
}) => {
	const a = await publishedAlbum(page, request);
	const made = await a.api.post('/watermarks', {
		kind: 'text',
		name: 'Mine',
		text: 'Mine',
		font: 'Inter',
		colour: '#ffffff',
		position: 'tiled',
		size: 20,
		opacity: 40
	});
	expect(made.status()).toBe(201);
	const { watermark } = (await made.json()) as { watermark: { id: string } };

	// No logo yet: a logo watermark is refused.
	const noLogo = await a.api.post('/watermarks', {
		kind: 'logo',
		name: 'Logo',
		position: 'centre',
		size: 20,
		opacity: 40
	});
	expect(noLogo.status()).toBe(400);

	const sample = await a.api.post('/watermarks/sample', {
		kind: 'text',
		text: 'Sample',
		font: 'Cormorant Garamond',
		colour: '#000000',
		position: 'centre',
		size: 30,
		opacity: 80
	});
	expect(sample.status()).toBe(200);
	expect(sample.headers()['content-type']).toBe('image/jpeg');
	expect((await sharp(await sample.body()).metadata()).width).toBe(1200);

	const other = client(request, await apiToken((await createAccount('Elm Studio')).email));
	expect(
		((await (await other.get('/watermarks')).json()) as { watermarks: [] }).watermarks
	).toEqual([]);
	expect((await other.patch(`/watermarks/${watermark.id}`, { opacity: 90 })).status()).toBe(404);
	expect((await other.delete(`/watermarks/${watermark.id}`)).status()).toBe(404);
	const { album } = (await (await other.post('/albums', { title: 'Theirs' })).json()) as {
		album: { id: string };
	};
	expect((await other.patch(`/albums/${album.id}`, { watermarkId: watermark.id })).status()).toBe(
		404
	);
	expect(
		(
			await other.post('/watermarks/sample', {
				kind: 'logo',
				position: 'centre',
				size: 20,
				opacity: 50,
				watermarkId: watermark.id
			})
		).status()
	).toBe(404);

	expect((await a.api.delete(`/watermarks/${watermark.id}`)).status()).toBe(204);
});

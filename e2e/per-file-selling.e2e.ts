import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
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
import { client, sendAll, sendTo } from './upload-api.ts';

// Per-file selling (owner, 18 Dec 2026): the photographer chooses, file by file, whether clients
// can download (or buy) it and order prints of it. Prints of a file that is not a JPEG are made
// from a print JPEG the photographer uploads, the same shape as the photo.

test.beforeEach(() => resetRateLimits());

/** A published album of two 3:2 photos, free downloads, with prints on. */
async function album(page: Page, request: APIRequestContext, studio: string) {
	const account = await createAccount(studio);
	const api = client(request, await apiToken(account.email));
	const res = await api.post('/albums', { title: 'Fern & Field' });
	const albumId = ((await res.json()) as { album: { id: string } }).album.id;
	const ids: string[] = [];
	for (const name of ['PJ_1.jpg', 'PJ_2.jpg']) {
		const photo = await makePhoto(page, name, { width: 1200, height: 800, gps: false });
		const up = await sendAll(api, albumId, photo, photo, { width: 1200, height: 800 });
		expect((await api.post(`/albums/${albumId}/uploads/${up.photoId}/complete`)).status()).toBe(
			200
		);
		ids.push(up.photoId);
	}
	const published = await api.post(`/albums/${albumId}/publish`);
	const { galleryPath } = (await published.json()) as { galleryPath: string };
	await api.patch('/me/selling', {
		onlinePayment: false,
		paymentInstructions: 'Bank transfer to 12-34-56 12345678, with your order number.'
	});
	await api.put('/me/price-list', {
		postagePence: 350,
		products: [
			{
				name: 'Print',
				sizes: [{ label: '', unit: 'in', widthTenths: 60, heightTenths: 40, pricePence: 900 }]
			}
		]
	});
	expect((await api.patch(`/albums/${albumId}`, { printOrdersEnabled: true })).status()).toBe(200);
	return { ...account, api, albumId, ids, key: galleryPath.slice(-8) };
}

type ClientPhoto = { id: string; downloadable: boolean; printable: boolean };
const galleryPhotos = async (request: APIRequestContext, key: string) =>
	(
		(await (await request.get(`/api/v1/galleries/${key}/photos`)).json()) as {
			photos: ClientPhoto[];
		}
	).photos;

test('view-only files cannot be downloaded; prints can be stopped per file', async ({
	page,
	request
}) => {
	const a = await album(page, request, 'Fern Studio');
	const [one, two] = a.ids;

	const set = await a.api.post(`/albums/${a.albumId}/photos/selling`, {
		photoIds: [one],
		downloadable: false
	});
	expect(set.status()).toBe(200);
	expect(await set.json()).toEqual({ changed: 1 });
	// Nothing to change, or a photo from elsewhere: refused, nothing changed.
	expect(
		(await a.api.post(`/albums/${a.albumId}/photos/selling`, { photoIds: [one] })).status()
	).toBe(400);
	const other = await createAccount('Other Studio');
	const stranger = client(request, await apiToken(other.email));
	const theirs = await stranger.post('/albums', { title: 'Theirs' });
	const theirAlbum = ((await theirs.json()) as { album: { id: string } }).album.id;
	expect(
		(
			await stranger.post(`/albums/${theirAlbum}/photos/selling`, {
				photoIds: [two],
				downloadable: false
			})
		).status()
	).toBe(404);

	const photos = await galleryPhotos(request, a.key);
	expect(photos.find((p) => p.id === one)).toMatchObject({ downloadable: false, printable: true });
	expect(photos.find((p) => p.id === two)).toMatchObject({ downloadable: true, printable: true });

	const download = (id: string) =>
		request.get(`/api/v1/galleries/${a.key}/photos/${id}/download`, { maxRedirects: 0 });
	const refused = await download(one);
	expect(refused.status()).toBe(403);
	expect(((await refused.json()) as { error: string }).error).toBe('not_downloadable');
	expect([200, 302, 303]).toContain((await download(two)).status());

	// Prints stopped on the second: the quote drops it.
	await a.api.post(`/albums/${a.albumId}/photos/selling`, { photoIds: [two], printable: false });
	const sizes = (
		(await (await a.api.get('/me/price-list')).json()) as {
			priceList: { products: { sizes: { id: string }[] }[] };
		}
	).priceList.products[0].sizes;
	const quote = await request.post(`/api/v1/galleries/${a.key}/basket/quote`, {
		data: {
			prints: [
				{
					id: 'x',
					photoId: two,
					sizeId: sizes[0].id,
					quantity: 1,
					crop: { x: 0, y: 0, w: 1, h: 1 }
				},
				{
					id: 'y',
					photoId: one,
					sizeId: sizes[0].id,
					quantity: 1,
					crop: { x: 0, y: 0, w: 1, h: 1 }
				}
			]
		}
	});
	const priced = (await quote.json()) as {
		prints: { lines: { id: string }[]; dropped: { id: string }[] };
	};
	expect(priced.prints.lines.map((l) => l.id)).toEqual(['y']);
	expect(priced.prints.dropped.map((l) => l.id)).toEqual(['x']);
});

test('a print JPEG is checked, kept and counted', async ({ page, request }) => {
	const a = await album(page, request, 'Print JPEG Studio');
	const [one] = a.ids;
	const base = `/albums/${a.albumId}/photos/${one}/print-jpeg`;
	type Started = { upload: { url: string; contentType: string } };

	async function send(file: Buffer) {
		const started = await a.api.post(base, { bytes: file.length });
		expect(started.status()).toBe(201);
		const { upload } = (await started.json()) as Started;
		expect(upload.contentType).toBe('image/jpeg');
		await sendTo(upload.url, file, upload.contentType);
		return a.api.post(`${base}/complete`);
	}
	const reason = async (res: Awaited<ReturnType<typeof send>>) => {
		expect(res.status()).toBe(422);
		return ((await res.json()) as { reason: string }).reason;
	};

	// Not the photo's shape (square, against 3:2): refused, and the upload is gone.
	const square = await makePhoto(page, 'square.jpg', { width: 1600, height: 1600, gps: false });
	expect(await reason(await send(square.buffer))).toBe('wrong_shape');
	expect(await query('SELECT * FROM print_upload WHERE photo_id = ?', [one])).toEqual([]);
	// Not a JPEG.
	expect(await reason(await send(Buffer.alloc(5000, 7)))).toBe('not_jpeg');

	// The right shape: kept, with its size, and counted towards storage.
	const good = await makePhoto(page, 'print.jpg', { width: 2400, height: 1600, gps: false });
	const done = await send(good.buffer);
	expect(done.status()).toBe(200);
	expect(((await done.json()) as { photo: { printJpeg: unknown } }).photo.printJpeg).toEqual({
		width: 2400,
		height: 1600,
		bytes: good.buffer.length
	});
	const [row] = await query<{ print_key: string; print_bytes: number }>(
		'SELECT print_key, print_bytes FROM photo WHERE id = ?',
		[one]
	);
	expect(Number(row.print_bytes)).toBe(good.buffer.length);

	// Removed.
	expect((await a.api.delete(base)).status()).toBe(204);
	expect((await a.api.delete(base)).status()).toBe(404);
	const [after] = await query<{ print_key: string | null }>(
		'SELECT print_key FROM photo WHERE id = ?',
		[one]
	);
	expect(after.print_key).toBeNull();
});

test('the photographer chooses in the album, and adds a print JPEG', async ({ page, request }) => {
	const a = await album(page, request, 'Grid Studio');
	await page.setViewportSize({ width: 1280, height: 900 });
	await signInWithCode(page, a.email);
	await page.goto(`/albums/${a.albumId}`);
	const tiles = page.getByRole('list', { name: 'Album photos' }).getByRole('listitem');
	await expect(tiles).toHaveCount(2);

	await tiles.nth(0).getByRole('checkbox').check();
	await page.getByLabel('What clients can do with them').selectOption('View only');
	await page.getByRole('button', { name: 'Apply' }).click();
	await expect(page.getByText('1 photo changed.')).toBeVisible();
	await expect(tiles.nth(0).getByText('View only')).toBeVisible();

	await page.getByLabel('What clients can do with them').selectOption('No prints');
	await page.getByRole('button', { name: 'Apply' }).click();
	await expect(tiles.nth(0).getByText('No prints')).toBeVisible();
	await expectAccessible(page);

	await page.getByLabel('What clients can do with them').selectOption('Order prints');
	await page.getByRole('button', { name: 'Apply' }).click();
	await expect(tiles.nth(0).getByText('No prints')).toBeHidden();
	// A JPEG prints from itself; a print JPEG can still be added (an edit for print).
	await expect(page.getByText('Prints of PJ_1.jpg are made from it.')).toBeVisible();
	await expect(page.getByRole('button', { name: 'Add print JPEG' })).toBeVisible();
	await query("UPDATE photo SET mime_type = 'image/heic' WHERE id = ?", [a.ids[0]]);
	await page.reload();
	await expect(tiles.nth(0).getByText('Needs print JPEG')).toBeVisible();
	await tiles.nth(0).getByRole('checkbox').check();
	await expect(page.getByText('need a print JPEG')).toBeVisible();
	const print = await makePhoto(page, 'print.jpg', { width: 2400, height: 1600, gps: false });
	await page.locator('input[type=file][accept="image/jpeg"]').setInputFiles({
		name: 'print.jpg',
		mimeType: 'image/jpeg',
		buffer: print.buffer
	});
	await expect(page.getByText(`Print JPEG added to PJ_1.jpg.`)).toBeVisible();
	await expect(page.getByText('made from its print JPEG (2400 × 1600 pixels)')).toBeVisible();
	await expect(tiles.nth(0).getByText('Needs print JPEG')).toBeHidden();
	await expect(page.getByRole('button', { name: 'Replace print JPEG' })).toBeVisible();
	await page.setViewportSize({ width: 360, height: 740 });
	await checkOnPhone(page, 'test-results/per-file-selling-phone.png');
});

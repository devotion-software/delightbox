import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
	apiToken,
	checkOnPhone,
	createAccount,
	query,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { makePhoto } from './photos.ts';
import { client, uploadPhotos } from './upload-api.ts';
import { makeZip } from './zips.ts';

// Imports from other platforms' downloads (owner, 18 Dec 2026). Step 2: the API the Import
// screen uses. Find or make the album and folders, upload into a folder, then carry on.

test.beforeEach(() => resetRateLimits());

type Prepared = {
	album: { id: string; title: string; status: string };
	created: boolean;
	folders: { name: string; id: string }[];
};

test('an import makes its album and folders, and carries on where it left off', async ({
	page,
	request
}) => {
	const account = await createAccount('Import Api');
	const api = client(request, await apiToken(account.email));
	const input = { key: 'imp-e2e1', title: 'Smith Wedding', folders: ['Ceremony', 'Party'] };

	const first = await api.post('/imports', input);
	expect(first.status()).toBe(201);
	const made = (await first.json()) as Prepared;
	expect(made).toMatchObject({ created: true, album: { title: 'Smith Wedding', status: 'draft' } });
	const ceremony = made.folders.find((f) => f.name === 'Ceremony')!.id;

	await uploadPhotos(page, api, made.album.id, ['IMG_0001.jpg'], { folderId: ceremony });
	const photos = (await (await api.get(`/albums/${made.album.id}/photos`)).json()) as {
		photos: { filename: string; folderId: string | null; originalBytes: number }[];
	};
	expect(photos.photos.map((p) => [p.filename, p.folderId])).toEqual([['IMG_0001.jpg', ceremony]]);

	// Dropping the same downloads again: the same album and folders, and the photo that
	// arrived is refused as a duplicate, so the browser skips it.
	const again = await api.post('/imports', input);
	expect(again.status()).toBe(200);
	const found = (await again.json()) as Prepared;
	expect(found.album.id).toBe(made.album.id);
	expect(found.folders).toEqual(made.folders);
	const dupe = await api.post(`/albums/${made.album.id}/uploads`, {
		filename: 'IMG_0001.jpg',
		fingerprint: 'x-1',
		originalBytes: photos.photos[0].originalBytes,
		previewBytes: 1,
		thumbBytes: 1,
		width: 1,
		height: 1,
		folderId: ceremony
	});
	expect(dupe.status()).toBe(409);
	expect(((await dupe.json()) as { error: string }).error).toBe('duplicate');

	expect((await api.post('/imports', { ...input, key: 'nope' })).status()).toBe(400);
});

// Step 3: the Import screen.

test('the Import screen makes albums from a zip and a folder, then carries on', async ({
	page
}, testInfo) => {
	test.setTimeout(120_000);
	const account = await createAccount('Import Screen');
	await signInWithCode(page, account.email);
	const photo = (name: string, hue: number) => makePhoto(page, name, { gps: true, hue });
	const [a, b, c, d] = await Promise.all([
		photo('IMG_0010.jpg', 10),
		photo('IMG_0002.jpg', 90),
		photo('Zoë.jpg', 180),
		photo('portrait.jpg', 270)
	]);
	const zip = makeZip([
		{ path: 'Smith Wedding/Ceremony/IMG_0010.jpg', data: a.buffer, deflate: true },
		{ path: 'Smith Wedding/Ceremony/IMG_0002.jpg', data: b.buffer },
		{ path: 'Smith Wedding/Party/Zoë.jpg', data: c.buffer, deflate: true },
		{ path: '__MACOSX/Smith Wedding/._IMG_0002.jpg', data: Buffer.from('mac') }
	]);
	const zipFile = { name: 'Smith_Wedding_2025.zip', mimeType: 'application/zip', buffer: zip };
	const folder = testInfo.outputPath('Rosa portraits');
	await mkdir(folder, { recursive: true });
	await writeFile(join(folder, d.name), d.buffer);

	await page.goto('/dashboard');
	await page.getByRole('link', { name: 'Import albums' }).first().click();
	await expect(page.getByRole('heading', { name: 'Import albums' })).toBeVisible();
	await page.getByLabel('Zips to import').setInputFiles(zipFile);
	await page.getByLabel('Folder to import').setInputFiles(folder);

	await expect(page.getByRole('heading', { name: '2 albums to make' })).toBeVisible();
	const titles = page.getByLabel('Album name');
	await expect(titles).toHaveCount(2);
	await expect(titles.nth(0)).toHaveValue('Rosa portraits');
	await expect(titles.nth(1)).toHaveValue('Smith Wedding 2025');
	await expect(page.getByText('2 folders · 3 files')).toBeVisible();
	await expect(page.getByText('Left out: 1 computer housekeeping file.')).toBeVisible();
	await expect(page.getByTestId('import-cost')).toContainText(
		'4 files (57 KB) stay within your free storage.'
	);
	await titles.nth(1).fill('The Smith Wedding');
	await page.setViewportSize({ width: 375, height: 812 });
	await checkOnPhone(page, 'test-results/import-review-phone.png');
	await page.setViewportSize({ width: 1280, height: 800 });

	await page.getByRole('button', { name: 'Import 2 albums' }).click();
	await expect(page.getByRole('heading', { name: 'Import finished' })).toBeVisible({
		timeout: 60_000
	});
	await expect(page.getByTestId('import-status')).toHaveText(['1 uploaded', '3 uploaded']);
	await page.setViewportSize({ width: 375, height: 812 });
	await checkOnPhone(page, 'test-results/import-done-phone.png');
	await page.setViewportSize({ width: 1280, height: 800 });

	const albums = await query<{ id: string; title: string; status: string }>(
		'SELECT a.id, a.title, a.status FROM album a JOIN photographer p ON p.id = a.photographer_id JOIN user u ON u.id = p.user_id WHERE u.email = ? ORDER BY a.title',
		[account.email]
	);
	expect(albums.map((x) => [x.title, x.status])).toEqual([
		['Rosa portraits', 'draft'],
		['The Smith Wedding', 'draft']
	]);
	const rows = await query<{ filename: string; folder: string | null }>(
		'SELECT p.filename, f.name AS folder FROM photo p LEFT JOIN folder f ON f.id = p.folder_id WHERE p.album_id = ? AND p.upload_status = ? ORDER BY f.position, p.position',
		[albums[1].id, 'ready']
	);
	// Number order within each folder.
	expect(rows.map((r) => [r.folder, r.filename])).toEqual([
		['Ceremony', 'IMG_0002.jpg'],
		['Ceremony', 'IMG_0010.jpg'],
		['Party', 'Zoë.jpg']
	]);

	// The same zip again: the same album, and nothing uploaded twice.
	await page.goto('/albums/import');
	await page.getByLabel('Zips to import').setInputFiles(zipFile);
	await page.getByRole('button', { name: 'Import 1 album' }).click();
	await expect(page.getByRole('heading', { name: 'Import finished' })).toBeVisible({
		timeout: 60_000
	});
	await expect(page.getByTestId('import-status')).toHaveText(
		'0 uploaded, 3 already there · carrying on in the album made before'
	);
	const count = await query<{ n: number }>(
		'SELECT count(*) AS n FROM album a JOIN photographer p ON p.id = a.photographer_id JOIN user u ON u.id = p.user_id WHERE u.email = ?',
		[account.email]
	);
	expect(Number(count[0].n)).toBe(2);
});

test('a damaged zip and loose files are explained', async ({ page }) => {
	const account = await createAccount('Import Problems');
	await signInWithCode(page, account.email);
	await page.goto('/albums/import');
	await page.getByLabel('Zips to import').setInputFiles([
		{ name: 'Broken.zip', mimeType: 'application/zip', buffer: Buffer.from('not a zip at all') },
		{ name: 'stray.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('x') }
	]);
	await expect(page.getByText(/Broken\.zip.*isn't a zip file/)).toBeVisible();
	await expect(page.getByText('1 file on its own was left out')).toBeVisible();
	await expect(page.getByRole('button', { name: /^Import/ })).toHaveCount(0);
});

test('an import cut off by a reload carries on when the same zip is dropped again', async ({
	page
}) => {
	test.setTimeout(120_000);
	const account = await createAccount('Import Reload');
	await signInWithCode(page, account.email);
	const photos = await Promise.all(
		['1.jpg', '2.jpg', '3.jpg'].map((name, i) => makePhoto(page, name, { gps: false, hue: i * 90 }))
	);
	const zipFile = {
		name: 'Lee Family.zip',
		mimeType: 'application/zip',
		buffer: makeZip(photos.map((p) => ({ path: p.name, data: p.buffer, deflate: true })))
	};

	// The first file finishes; then the connection "drops" before the others are checked.
	let completes = 0;
	await page.route(/\/uploads\/[0-9a-z]+\/complete$/, async (route) => {
		if (++completes > 1) return route.abort('internetdisconnected');
		return route.continue();
	});
	await page.goto('/albums/import');
	await page.getByLabel('Zips to import').setInputFiles(zipFile);
	await page.getByRole('button', { name: 'Import 1 album' }).click();
	await expect.poll(() => completes, { timeout: 30_000 }).toBeGreaterThan(1);
	page.on('dialog', (d) => void d.accept()); // "leave page?" while importing
	await page.unrouteAll({ behavior: 'ignoreErrors' });
	await page.reload();

	await page.getByLabel('Zips to import').setInputFiles(zipFile);
	await page.getByRole('button', { name: 'Import 1 album' }).click();
	await expect(page.getByRole('heading', { name: 'Import finished' })).toBeVisible({
		timeout: 60_000
	});
	await expect(page.getByTestId('import-status')).toHaveText(
		'2 uploaded, 1 already there · carrying on in the album made before'
	);
	const rows = await query<{ filename: string; upload_status: string }>(
		'SELECT ph.filename, ph.upload_status FROM photo ph JOIN album a ON a.id = ph.album_id JOIN photographer p ON p.id = a.photographer_id JOIN user u ON u.id = p.user_id WHERE u.email = ? ORDER BY ph.position',
		[account.email]
	);
	expect(rows.map((r) => [r.filename, r.upload_status])).toEqual([
		['1.jpg', 'ready'],
		['2.jpg', 'ready'],
		['3.jpg', 'ready']
	]);
});

import { expect, test } from '@playwright/test';
import { readZip } from '../src/lib/server/read-zip.test-helper.ts';
import {
	apiToken,
	checkOnPhone,
	createAccount,
	query,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { client, newAlbum, uploadPhotos } from './upload-api.ts';

// API keys for a photographer's own website, and the account export (22 Dec 2026).

test.beforeEach(() => resetRateLimits());

test('a key made on the Account page reads albums and photos, and nothing else', async ({
	page,
	request
}) => {
	test.setTimeout(120_000);
	const account = await createAccount('Key Studio');
	const api = client(request, await apiToken(account.email));
	const albumId = await newAlbum(api, 'For my website');
	const [photoId] = await uploadPhotos(page, api, albumId, ['IMG_1.jpg']);

	await signInWithCode(page, account.email);
	await page.goto('/account/api-keys');
	await page.getByLabel('Name').fill('My website');
	await page.getByRole('button', { name: 'Create key' }).click();
	const token = (await page.locator('.token').textContent())!.trim();
	expect(token).toMatch(/^dbx_[0-9a-z]{32}$/);
	await page.setViewportSize({ width: 360, height: 740 });
	await checkOnPhone(page, 'test-results/api-keys-phone.png');
	await page.reload();
	await expect(page.locator('main strong', { hasText: 'My website' })).toBeVisible();
	await expect(page.locator('main')).not.toContainText(token);

	const site = client(request, token);
	const { albums } = (await (await site.get('/albums')).json()) as { albums: { id: string }[] };
	expect(albums.map((a) => a.id)).toEqual([albumId]);
	const { photos } = (await (await site.get(`/albums/${albumId}/photos`)).json()) as {
		photos: { id: string; previewUrl: string }[];
	};
	expect(photos.map((p) => p.id)).toEqual([photoId]);
	expect((await fetch(photos[0].previewUrl)).status).toBe(200);
	const original = await site.get(`/albums/${albumId}/photos/${photoId}/original`);
	expect(original.status()).toBe(200);
	expect((await original.body()).subarray(0, 2).toString('hex')).toBe('ffd8');

	// Read only, and only those endpoints.
	expect((await site.post('/albums', { title: 'No' })).status()).toBe(403);
	expect((await site.delete(`/albums/${albumId}`)).status()).toBe(403);
	for (const path of ['/me', '/me/api-keys', '/me/export', `/albums/${albumId}/export`])
		expect((await site.get(path)).status(), path).toBe(403);

	// Not another studio's album, nor one Delightbox removed.
	const other = await createAccount('Other Studio');
	const otherAlbum = await newAlbum(client(request, await apiToken(other.email)), 'Theirs');
	expect((await site.get(`/albums/${otherAlbum}/photos`)).status()).toBe(404);
	await query('UPDATE album SET taken_down_at = NOW(3) WHERE id = ?', [albumId]);
	expect((await site.get(`/albums/${albumId}/photos`)).status()).toBe(404);
	await query('UPDATE album SET taken_down_at = NULL WHERE id = ?', [albumId]);

	await page.getByRole('button', { name: 'Delete My website' }).click();
	await expect(page.getByText('It has stopped working')).toBeVisible();
	expect((await site.get('/albums')).status()).toBe(401);
});

test('the export holds every original and record, and no secrets', async ({ page, request }) => {
	test.setTimeout(120_000);
	const account = await createAccount('Export Studio');
	const api = client(request, await apiToken(account.email));
	const albumId = await newAlbum(api, 'Ann & Bob: "Wedding"');
	const { folder } = (await (
		await api.post(`/albums/${albumId}/folders`, { name: 'Ceremony' })
	).json()) as { folder: { id: string } };
	await uploadPhotos(page, api, albumId, ['one.jpg']);
	await uploadPhotos(page, api, albumId, ['two.jpg'], { folderId: folder.id });
	const access = await api.put(`/albums/${albumId}/access`, { mode: 'pin' });
	expect(access.status()).toBe(200);

	const whole = await api.get('/me/export');
	expect(whole.status()).toBe(200);
	expect(whole.headers()['content-disposition']).toContain('delightbox-');
	const files = await readZip(await whole.body());
	const names = files.map((f) => f.name);
	expect(names).toContain('Read me.txt');
	const photos = names.filter((n) => n.startsWith('Albums/'));
	expect(photos.map((n) => n.split('/').slice(2).join('/')).sort()).toEqual([
		'Ceremony/two.jpg',
		'one.jpg'
	]);

	const json = files.find((f) => f.name === 'Account data/account.json')!.data!.toString();
	const data = JSON.parse(json) as { albums: { title: string; photos: unknown[] }[] };
	expect(data.albums).toHaveLength(1);
	expect(data.albums[0].photos).toHaveLength(2);
	expect(json).not.toMatch(/hash|scrypt|originalKey|X-Amz/i);

	const records = await readZip(await (await api.get('/me/export?include=data')).body());
	expect(records.some((f) => f.name.startsWith('Albums/'))).toBe(false);
	expect((await api.get('/me/export?include=nope')).status()).toBe(400);
	expect((await api.get('/me/export?include=prints')).status()).toBe(404);

	const one = await readZip(await (await api.get(`/albums/${albumId}/export`)).body());
	expect(one.map((f) => f.name).sort()).toEqual(['Ceremony/two.jpg', 'one.jpg']);

	// Photos of an album Delightbox removed are held back; the account's records still come.
	await query('UPDATE album SET taken_down_at = NOW(3) WHERE id = ?', [albumId]);
	expect((await api.get(`/albums/${albumId}/export`)).status()).toBe(403);
	const held = await readZip(await (await api.get('/me/export')).body());
	expect(held.some((f) => f.name.startsWith('Albums/'))).toBe(false);
	await query('UPDATE album SET taken_down_at = NULL WHERE id = ?', [albumId]);

	await signInWithCode(page, account.email);
	await page.setViewportSize({ width: 360, height: 740 });
	await page.goto('/account/export');
	await expect(page.getByRole('link', { name: 'Download everything' })).toBeVisible();
	await checkOnPhone(page, 'test-results/export-phone.png');
	const started = page.waitForEvent('download');
	await page.getByRole('link', { name: 'Download account data' }).click();
	expect((await started).suggestedFilename()).toMatch(/^delightbox-.*-data\.zip$/);
});

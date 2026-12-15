import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { crc32 } from 'node:zlib';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readZip } from '../src/lib/server/read-zip.test-helper.ts';
import { E2E } from './env.ts';
import { apiToken, createAccount, expectAccessible, query, resetRateLimits } from './helpers.ts';
import { makePhoto, storage } from './photos.ts';
import { client, type Client } from './upload-api.ts';

// Album zips (step 18). Phase 2's acceptance check: a 500-photo album downloads cleanly. The
// photos are put straight into storage and the database (uploading 500 through the browser is
// covered elsewhere and would take minutes); everything after that is the real app.

test.beforeEach(() => resetRateLimits());

const id = () => Array.from(randomBytes(25), (b) => (b % 36).toString(36)).join('');

type Spec = { filename: string; folder: string | null; bytes: number };
type Album = {
	api: Client;
	albumId: string;
	key: string;
	path: string;
	folders: Record<string, string>;
	/** Each photo's original, in album order. */
	photos: (Spec & { id: string; data: Buffer; crc: number })[];
};

/** A published album holding these photos, made directly in storage and the database. */
async function albumWith(
	page: Page,
	request: APIRequestContext,
	title: string,
	folderNames: string[],
	specs: Spec[]
): Promise<Album> {
	const account = await createAccount('Alder Studio');
	const api = client(request, await apiToken(account.email));
	const created = await api.post('/albums', { title });
	const albumId = ((await created.json()) as { album: { id: string } }).album.id;
	const folders: Record<string, string> = {};
	for (const name of folderNames) {
		const res = await api.post(`/albums/${albumId}/folders`, { name });
		folders[name] = ((await res.json()) as { folder: { id: string } }).folder.id;
	}
	const [{ photographer_id: pid }] = await query<{ photographer_id: string }>(
		'SELECT photographer_id FROM album WHERE id = ?',
		[albumId]
	);

	// One real small JPEG serves as every photo's thumbnail and preview.
	const view = await makePhoto(page, 'view.jpg', { width: 300, height: 200, gps: false });
	const viewKey = `${pid}/${albumId}/e2e-view`;
	await storage.put(viewKey, view.buffer, 'image/jpeg');

	const photos = specs.map((s) => {
		const data = randomBytes(s.bytes);
		return { ...s, id: id(), data, crc: crc32(data) };
	});
	for (let i = 0; i < photos.length; i += 25) {
		await Promise.all(
			photos
				.slice(i, i + 25)
				.map((p) => storage.put(`${pid}/${albumId}/${p.id}`, p.data, 'image/jpeg'))
		);
	}
	const now = new Date();
	const rows = photos.map((p, position) => [
		p.id,
		pid,
		albumId,
		p.folder ? folders[p.folder] : null,
		position,
		p.filename,
		'image/jpeg',
		300,
		200,
		p.bytes,
		`${pid}/${albumId}/${p.id}`,
		viewKey,
		viewKey,
		new Date(Date.UTC(2026, 5, 14, 15, 42, 18)),
		'ready',
		now,
		now
	]);
	await query(
		`INSERT INTO photo (id, photographer_id, album_id, folder_id, position, filename, mime_type,
			width, height, original_bytes, original_key, preview_key, thumb_key, taken_at,
			upload_status, created_at, updated_at) VALUES ?`,
		[rows]
	);
	const published = await api.post(`/albums/${albumId}/publish`);
	const { galleryPath } = (await published.json()) as { galleryPath: string };
	return { api, albumId, key: galleryPath.slice(-8), path: galleryPath, folders, photos };
}

/** Waits for the checksum task (every minute) to reach the album's photos. */
async function checksummed(album: Album) {
	await expect
		.poll(
			async () =>
				(
					await query<{ n: number }>(
						'SELECT COUNT(*) AS n FROM photo WHERE album_id = ? AND crc32 IS NULL',
						[album.albumId]
					)
				)[0].n,
			{ timeout: 150_000, intervals: [2_000] }
		)
		.toBe(0);
}

test('a 500-photo album downloads as one zip, and a dropped download resumes', async ({
	page,
	request
}) => {
	test.setTimeout(240_000);
	const specs: Spec[] = Array.from({ length: 500 }, (_, i) => ({
		filename: `IMG_${String(i).padStart(4, '0')}.jpg`,
		folder: i < 100 ? null : i < 300 ? 'Ceremony' : 'Party & Dancing',
		bytes: 2_000 + ((i * 7919) % 30_000)
	}));
	// Two photos with the same name in one folder, and one differing only in case.
	specs[101].filename = specs[100].filename;
	specs[1].filename = specs[0].filename.toLowerCase();
	const a = await albumWith(page, request, 'Five hundred', ['Ceremony', 'Party & Dancing'], specs);

	const expectedNames = a.photos.map((p, i) => {
		const dir = p.folder ? `${p.folder}/` : '';
		if (i === 101) return `${dir}IMG_0100 (2).jpg`;
		if (i === 1) return 'img_0000 (2).jpg';
		return dir + p.filename;
	});

	// In the gallery: Download, then the whole album.
	await page.goto(a.path);
	await page.getByRole('button', { name: 'Download', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Download photos' });
	await expect(dialog.getByRole('link')).toHaveText([
		/All photos\s*500 photos · 8 MB/,
		/Ceremony\s*200 photos · 3 MB/,
		/Party & Dancing\s*200 photos · 3 MB/
	]);
	await expectAccessible(page);
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		dialog.getByRole('link', { name: /^All photos/ }).click()
	]);
	expect(download.suggestedFilename()).toBe('five-hundred.zip');
	const saved = await readFile(await download.path());
	const entries = await readZip(saved, { keepData: false });
	expect(entries.map((e) => e.name)).toEqual(expectedNames);
	for (const [i, e] of entries.entries()) {
		expect(e.size, e.name).toBe(a.photos[i].bytes);
		expect(e.crc32, e.name).toBe(a.photos[i].crc);
		expect(e.actualCrc32, e.name).toBe(a.photos[i].crc);
	}

	// The checksum task fills in every photo, with the same checksums.
	await checksummed(a);
	const stored = await query<{ id: string; crc32: number }>(
		'SELECT id, crc32 FROM photo WHERE album_id = ?',
		[a.albumId]
	);
	const byId = new Map(stored.map((r) => [r.id, r.crc32]));
	expect(a.photos.every((p) => byId.get(p.id) === p.crc)).toBe(true);

	// Now the zip can resume: a download cut off part-way carries on from where it stopped.
	const url = `/api/v1/galleries/${a.key}/zip`;
	const whole = await request.get(url);
	expect(whole.status()).toBe(200);
	const headers = whole.headers();
	expect(headers['accept-ranges']).toBe('bytes');
	expect(headers['cache-control']).toBe('private, no-store');
	const body = await whole.body();
	expect(Number(headers['content-length'])).toBe(body.length);
	const cut = Math.floor(body.length * 0.37);
	const rest = await request.get(url, {
		headers: { range: `bytes=${cut}-`, 'if-range': headers['etag'] }
	});
	expect(rest.status()).toBe(206);
	expect(rest.headers()['content-range']).toBe(`bytes ${cut}-${body.length - 1}/${body.length}`);
	expect(Buffer.concat([body.subarray(0, cut), await rest.body()]).equals(body)).toBe(true);
	expect((await readZip(body, { keepData: false })).map((e) => e.name)).toEqual(expectedNames);

	// A partial copy of another version starts again from the beginning.
	const stale = await request.get(url, { headers: { range: 'bytes=100-', 'if-range': '"old"' } });
	expect(stale.status()).toBe(200);
});

test('zips of a folder and of favourites; HEAD; refusals', async ({
	page,
	request,
	playwright
}) => {
	const a = await albumWith(
		page,
		request,
		'Small set',
		['Ceremony'],
		[
			{ filename: 'loose.jpg', folder: null, bytes: 3000 },
			{ filename: 'vows.jpg', folder: 'Ceremony', bytes: 4000 },
			{ filename: 'rings.jpg', folder: 'Ceremony', bytes: 5000 }
		]
	);
	// Its folder stays empty, so its gallery shows no folders. Big enough that its zip is still
	// streaming while the test holds it open.
	const b = await albumWith(
		page,
		request,
		'Other',
		['Theirs'],
		[
			{ filename: 'x.jpg', folder: null, bytes: 1000 },
			{ filename: 'big.jpg', folder: null, bytes: 40_000_000 }
		]
	);
	const visitor = await playwright.request.newContext({
		baseURL: E2E.origin,
		extraHTTPHeaders: { origin: E2E.origin }
	});
	const zipUrl = (query = '', key = a.key) => `/api/v1/galleries/${key}/zip${query}`;
	const names = async (res: { body: () => Promise<Buffer> }) =>
		(await readZip(await res.body(), { keepData: false })).map((e) => e.name);

	const folder = await visitor.get(zipUrl(`?folder=${a.folders.Ceremony}`));
	expect(folder.status()).toBe(200);
	expect(folder.headers()['content-disposition']).toContain('filename="small-set-ceremony.zip"');
	expect(await names(folder)).toEqual(['vows.jpg', 'rings.jpg']);

	// Favourites: none yet, then the visitor's own picks only.
	const none = await visitor.get(zipUrl('?favourites'));
	expect(none.status()).toBe(404);
	expect(await none.json()).toMatchObject({ error: 'no_photos' });
	const rings = a.photos[2].id;
	await visitor.put(`/api/v1/galleries/${a.key}/favourites/${rings}`, { data: { name: 'Mo' } });
	const favs = await visitor.get(zipUrl('?favourites'));
	expect(favs.headers()['content-disposition']).toContain('filename="small-set-favourites.zip"');
	expect(await names(favs)).toEqual(['rings.jpg']);
	expect((await request.get(zipUrl('?favourites'))).status()).toBe(404);

	// HEAD gives the size without the zip; past the end is 416 once ranges are on.
	await query('UPDATE photo SET crc32 = 0 WHERE album_id = ? AND crc32 IS NULL', [a.albumId]);
	const head = await visitor.head(zipUrl());
	expect(head.status()).toBe(200);
	const size = Number(head.headers()['content-length']);
	expect(size).toBeGreaterThan(12_000);
	expect(head.headers()['accept-ranges']).toBe('bytes');
	const past = await visitor.get(zipUrl(), { headers: { range: `bytes=${size}-` } });
	expect(past.status()).toBe(416);
	expect(past.headers()['content-range']).toBe(`bytes */${size}`);

	// Another album's folder, or a made-up choice.
	expect((await visitor.get(zipUrl(`?folder=${b.folders.Theirs}`))).status()).toBe(404);
	expect((await visitor.get(zipUrl('?folder=nope'))).status()).toBe(400);

	// Two zips at once per visitor; a third waits until one finishes.
	const origin = E2E.origin;
	const big = origin + zipUrl('', b.key);
	const open = await Promise.all([fetch(big), fetch(big)]);
	expect(open.map((r) => r.status)).toEqual([200, 200]);
	// Another album's zip counts too.
	const third = await fetch(origin + zipUrl());
	expect(third.status).toBe(429);
	expect(third.headers.get('retry-after')).toBe('60');
	for (const r of open) await r.body!.cancel();
	await expect
		.poll(async () => {
			const res = await fetch(origin + zipUrl());
			await res.body?.cancel();
			return res.status;
		})
		.toBe(200);

	// Downloads off: no button, and a refusal. A PIN album: nothing until unlocked.
	await a.api.patch(`/albums/${a.albumId}`, { downloadMode: 'off' });
	const off = await visitor.get(zipUrl());
	expect(off.status()).toBe(403);
	expect(await off.json()).toMatchObject({ error: 'downloads_off' });
	await page.goto(a.path);
	await expect(page.getByRole('button', { name: /^Favourites/ })).toBeVisible();
	await expect(page.getByRole('button', { name: 'Download', exact: true })).toHaveCount(0);
	await a.api.patch(`/albums/${a.albumId}`, { downloadMode: 'free' });
	await a.api.put(`/albums/${a.albumId}/access`, { mode: 'pin' });
	const locked = await request.get(zipUrl());
	expect(locked.status()).toBe(401);

	// An album with no folders and favourites off offers a single "Download all".
	await b.api.patch(`/albums/${b.albumId}`, { favouritesEnabled: false });
	await page.goto(b.path);
	const all = page.getByRole('link', { name: 'Download all' });
	await expect(all).toHaveAttribute('href', zipUrl('', b.key));
	await visitor.dispose();
});

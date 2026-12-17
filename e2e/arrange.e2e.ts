import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { apiToken, createAccount, expectAccessible, query, signInWithCode } from './helpers.ts';
import { client, newAlbum, uploadPhotos } from './upload-api.ts';

// Arranging photos and folders (step 10): API, mouse, several photos at once, keyboard,
// "Move to…", folders and touch.

/** Two loose photos, one in "Ceremony", and an empty folder "Party". */
async function album(page: Page, request: APIRequestContext) {
	const account = await createAccount('Arrange Studio');
	const api = client(request, await apiToken(account.email));
	const albumId = await newAlbum(api, 'Arranged');
	const folder = async (name: string) =>
		(
			(await (await api.post(`/albums/${albumId}/folders`, { name })).json()) as {
				folder: { id: string };
			}
		).folder.id;
	const ceremony = await folder('Ceremony');
	const party = await folder('Party');
	const [one, two] = await uploadPhotos(page, api, albumId, ['AR_01.jpg', 'AR_02.jpg']);
	const [three] = await uploadPhotos(page, api, albumId, ['AR_03.jpg'], { folderId: ceremony });
	return { ...account, api, albumId, ceremony, party, one, two, three };
}

/** Section contents straight from the database: folder name (or '-') → filenames in order. */
async function arrangement(albumId: string) {
	const rows = await query<{ folder: string | null; filename: string }>(
		`SELECT f.name AS folder, p.filename FROM photo p LEFT JOIN folder f ON f.id = p.folder_id
		 WHERE p.album_id = ? ORDER BY f.position IS NOT NULL, f.position, p.position`,
		[albumId]
	);
	const out: Record<string, string[]> = {};
	for (const r of rows) (out[r.folder ?? '-'] ??= []).push(r.filename);
	return out;
}

const zone = (page: Page, name: string) => page.getByRole('list', { name: `${name} photos` });
const tile = (page: Page, filename: string) =>
	page.getByRole('listitem', { name: filename, exact: true });
/** The drag library is attached once the page has started up: it makes each photo focusable. */
async function open(page: Page, albumId: string) {
	await page.goto(`/albums/${albumId}`);
	await expect(
		page
			.getByRole('list', { name: /photos$/ })
			.first()
			.getByRole('listitem')
			.first()
	).toHaveAttribute('tabindex', '0');
}
const saved = (page: Page) =>
	expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

async function drag(page: Page, from: Locator, to: Locator) {
	await to.scrollIntoViewIfNeeded();
	await from.scrollIntoViewIfNeeded();
	const a = (await from.boundingBox())!;
	const b = (await to.boundingBox())!;
	await page.mouse.move(a.x + a.width / 2, a.y + a.height / 3);
	await page.mouse.down();
	await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 3 + 10, { steps: 3 });
	await page.mouse.move(b.x + b.width / 2, b.y + b.height / 3, { steps: 15 });
	await page.waitForTimeout(150);
	await page.mouse.up();
}

test('the API places photos and orders folders, and refuses stale changes', async ({
	page,
	request
}) => {
	const a = await album(page, request);
	const place = (body: object) => a.api.post(`/albums/${a.albumId}/photos/place`, body);

	expect((await place({ photoIds: [a.two], folderId: null, beforePhotoId: a.one })).status()).toBe(
		204
	);
	expect(
		(await place({ photoIds: [a.one], folderId: a.party, beforePhotoId: null })).status()
	).toBe(204);
	expect(await arrangement(a.albumId)).toEqual({
		'-': ['AR_02.jpg'],
		Ceremony: ['AR_03.jpg'],
		Party: ['AR_01.jpg']
	});

	const stale = await place({ photoIds: [a.two], folderId: null, beforePhotoId: a.three });
	expect(stale.status()).toBe(409);
	expect(await stale.json()).toMatchObject({ error: 'stale_position' });
	expect((await place({ photoIds: [a.two], folderId: null })).status()).toBe(400);

	const order = (folderIds: string[]) =>
		a.api.put(`/albums/${a.albumId}/folders/order`, { folderIds });
	expect((await order([a.party, a.ceremony])).status()).toBe(204);
	expect(Object.keys(await arrangement(a.albumId))).toEqual(['-', 'Party', 'Ceremony']);
	const partial = await order([a.party]);
	expect(partial.status()).toBe(409);
	expect(await partial.json()).toMatchObject({ error: 'stale_order' });

	// Clients see the new order.
	const [row] = await query<{ url_key: string }>('SELECT url_key FROM album WHERE id = ?', [
		a.albumId
	]);
	await query(`UPDATE album SET status = 'published' WHERE id = ?`, [a.albumId]);
	const gallery = (await (await request.get(`/api/v1/galleries/${row.url_key}/photos`)).json()) as {
		photos: { filename: string }[];
	};
	expect(gallery.photos.map((p) => p.filename)).toEqual(['AR_02.jpg', 'AR_01.jpg', 'AR_03.jpg']);
});

test('drag photos with the mouse, into an empty folder and several at once', async ({
	page,
	request
}) => {
	const a = await album(page, request);
	await signInWithCode(page, a.email);
	await open(page, a.albumId);
	// An empty folder is still a place to drop photos.
	await expect(zone(page, 'Party').getByRole('listitem')).toHaveCount(0);

	await drag(page, tile(page, 'AR_02.jpg'), zone(page, 'Party'));
	await saved(page);
	await expect(zone(page, 'Party').getByRole('listitem')).toHaveAccessibleName('AR_02.jpg');
	expect(await arrangement(a.albumId)).toEqual({
		'-': ['AR_01.jpg'],
		Ceremony: ['AR_03.jpg'],
		Party: ['AR_02.jpg']
	});

	// Select two photos and drag one of them: both move, in album order.
	await page.getByRole('checkbox', { name: 'AR_01.jpg' }).check();
	await page.getByRole('checkbox', { name: 'AR_02.jpg' }).check();
	await drag(page, tile(page, 'AR_02.jpg'), tile(page, 'AR_03.jpg'));
	await saved(page);
	await expect
		.poll(() => arrangement(a.albumId))
		.toEqual({ Ceremony: ['AR_01.jpg', 'AR_02.jpg', 'AR_03.jpg'] });
	await page.reload();
	await expect(zone(page, 'Ceremony').getByRole('listitem')).toHaveCount(3);
	await expectAccessible(page);
});

test('arrange with the keyboard: photos, Move to…, and folders', async ({ page, request }) => {
	const a = await album(page, request);
	await signInWithCode(page, a.email);
	await open(page, a.albumId);

	// Space picks up, an arrow moves, Space drops; each step is announced.
	await tile(page, 'AR_02.jpg').focus();
	await page.keyboard.press('Space');
	await page.keyboard.press('ArrowLeft');
	await page.keyboard.press('Space');
	await saved(page);
	expect((await arrangement(a.albumId))['-']).toEqual(['AR_02.jpg', 'AR_01.jpg']);
	await expect(
		page
			.locator('[aria-live], [role=alert]')
			.filter({ hasText: /AR_02\.jpg/ })
			.first()
	).toBeAttached();

	// Move to…
	await page.getByRole('checkbox', { name: 'AR_03.jpg' }).check();
	await page
		.getByLabel('Move selected photos to')
		.selectOption({ label: 'Start, not in a folder' });
	await page.getByRole('button', { name: 'Move', exact: true }).click();
	await saved(page);
	expect(await arrangement(a.albumId)).toEqual({ '-': ['AR_03.jpg', 'AR_02.jpg', 'AR_01.jpg'] });

	// Folders, with the handle.
	await page.getByLabel('Drag to reorder Party').focus();
	await page.keyboard.press('Space');
	await page.keyboard.press('ArrowUp');
	await page.keyboard.press('Space');
	await saved(page);
	const [first] = await query<{ name: string }>(
		'SELECT name FROM folder WHERE album_id = ? ORDER BY position LIMIT 1',
		[a.albumId]
	);
	expect(first.name).toBe('Party');
	await page.reload();
	await expect(page.getByRole('heading', { level: 3 })).toHaveText([
		'Not in a folder',
		'Party',
		'Ceremony'
	]);
});

test('a failed save puts the photos back and says so', async ({ page, request }) => {
	const a = await album(page, request);
	await signInWithCode(page, a.email);
	await open(page, a.albumId);
	await page.route(/photos\/place$/, (route) => route.abort());
	await drag(page, tile(page, 'AR_01.jpg'), zone(page, 'Party'));
	await expect(page.getByRole('status').filter({ hasText: 'could not be saved' })).toBeVisible();
	await expect(
		zone(page, 'Album')
			.or(page.getByRole('list', { name: 'Photos not in a folder' }))
			.getByRole('listitem')
	).toHaveCount(2);
	await expect(zone(page, 'Party').getByRole('listitem')).toHaveCount(0);
});

test.describe('on a phone', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

	test('hold, then drag a photo to another place', async ({ page, request }) => {
		const a = await album(page, request);
		await signInWithCode(page, a.email);
		await open(page, a.albumId);
		const cdp = await page.context().newCDPSession(page);
		const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
			cdp.send('Input.dispatchTouchEvent', {
				type,
				touchPoints: type === 'touchEnd' ? [] : [{ x, y }]
			});
		await tile(page, 'AR_01.jpg').scrollIntoViewIfNeeded();
		const from = (await tile(page, 'AR_01.jpg').boundingBox())!;
		const to = (await tile(page, 'AR_02.jpg').boundingBox())!;
		const x = from.x + from.width / 2;
		const y = from.y + from.height / 3;
		await touch('touchStart', x, y);
		await page.waitForTimeout(300);
		for (let i = 1; i <= 12; i++) {
			await touch('touchMove', x + ((to.x - from.x) * i) / 12, y + ((to.y - from.y) * i) / 12);
		}
		await page.waitForTimeout(150);
		await touch('touchEnd');
		await saved(page);
		expect((await arrangement(a.albumId))['-']).toEqual(['AR_02.jpg', 'AR_01.jpg']);
	});
});

test('without folders, "Move to…" offers the start and end of the album', async ({
	page,
	request
}) => {
	const account = await createAccount('Plain Album Studio');
	const api = client(request, await apiToken(account.email));
	const albumId = await newAlbum(api, 'No folders');
	await uploadPhotos(page, api, albumId, ['PL_01.jpg', 'PL_02.jpg']);
	await signInWithCode(page, account.email);
	await open(page, albumId);
	await page.getByRole('checkbox', { name: 'PL_02.jpg' }).check();
	const menu = page.getByLabel('Move selected photos to');
	await expect(menu.getByRole('option')).toHaveText([
		'Move to…',
		'Start of the album',
		'End of the album'
	]);
	await menu.selectOption({ label: 'Start of the album' });
	await page.getByRole('button', { name: 'Move', exact: true }).click();
	await saved(page);
	expect(await arrangement(albumId)).toEqual({ '-': ['PL_02.jpg', 'PL_01.jpg'] });
});

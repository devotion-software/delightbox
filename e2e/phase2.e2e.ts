import { mkdirSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
	apiToken,
	checkOnPhone,
	createAccount,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { makePhoto } from './photos.ts';
import { client, sendAll } from './upload-api.ts';

// Phase 2 checks (docs/PHASES.md): every screen Phase 2 added, in the state a client or
// photographer would see it, works on a phone. The 500-photo zip check is e2e/zips.e2e.ts.
// Screenshots go to test-results/phase2/ for a person to look at.

const SHOTS = 'test-results/phase2';
mkdirSync(SHOTS, { recursive: true });
const PHONE = { width: 360, height: 740 };
const checkPhone = (page: Page, name: string) => checkOnPhone(page, `${SHOTS}/phone-${name}.png`);

test.beforeEach(() => resetRateLimits());

/** A published album with a folder (so the Download list shows), and a text watermark. */
async function album(page: Page, request: APIRequestContext) {
	const account = await createAccount('Fern & Field');
	const api = client(request, await apiToken(account.email));
	const res = await api.post('/albums', { title: 'Summer fete', shootDate: '2026-07-11' });
	const albumId = ((await res.json()) as { album: { id: string } }).album.id;
	const folder = await api.post(`/albums/${albumId}/folders`, { name: 'Stalls' });
	const folderId = ((await folder.json()) as { folder: { id: string } }).folder.id;
	const ids: string[] = [];
	for (const hue of [20, 140, 260]) {
		const photo = await makePhoto(page, `FT_${hue}.jpg`, {
			width: 1200,
			height: 800,
			gps: false,
			hue
		});
		const up = await sendAll(api, albumId, photo, photo, { width: 1200, height: 800 });
		await api.post(`/albums/${albumId}/uploads/${up.photoId}/complete`);
		ids.push(up.photoId);
	}
	await api.post(`/albums/${albumId}/photos/place`, {
		photoIds: [ids[2]],
		folderId,
		beforePhotoId: null
	});
	const mark = await api.post('/watermarks', {
		kind: 'text',
		name: 'Proof',
		text: 'PROOF',
		font: 'Manrope',
		colour: '#ffffff',
		position: 'tiled',
		size: 20,
		opacity: 40
	});
	const watermarkId = ((await mark.json()) as { watermark: { id: string } }).watermark.id;
	const published = await api.post(`/albums/${albumId}/publish`);
	const { galleryPath } = (await published.json()) as { galleryPath: string };
	return { ...account, api, albumId, watermarkId, path: galleryPath };
}

test('every Phase 2 client screen works on a phone', async ({ page, request }) => {
	test.setTimeout(240_000);
	const a = await album(page, request);
	const visitor = await (await page.context().browser()!.newContext({ viewport: PHONE })).newPage();

	// Favourites: the name prompt, then the favourites view.
	await visitor.goto(a.path);
	await visitor.getByRole('button', { name: 'Favourite FT_20.jpg', exact: true }).click();
	const prompt = visitor.getByRole('dialog', { name: 'Save your favourites' });
	await expect(prompt).toBeVisible();
	await checkPhone(visitor, 'favourites-name');
	await prompt.getByLabel('Your name').fill('Ann Smith');
	await prompt.getByRole('button', { name: 'Save favourite' }).click();
	await visitor.getByRole('button', { name: 'Favourites (1)' }).click();
	await checkPhone(visitor, 'favourites-view');
	await visitor.getByRole('button', { name: 'Show all photos' }).click();

	// Downloads: the list of zips, and the viewer's download link.
	await visitor.getByRole('button', { name: 'Download', exact: true }).click();
	await expect(visitor.getByRole('dialog', { name: 'Download photos' })).toBeVisible();
	await checkPhone(visitor, 'download-list');
	await visitor.keyboard.press('Escape');
	await visitor.getByRole('button', { name: 'Open FT_140.jpg' }).click();
	await expect(visitor.getByRole('link', { name: 'Download FT_140.jpg' })).toBeVisible();
	await checkPhone(visitor, 'viewer-download');
	await visitor.keyboard.press('Escape');

	// A watermarked album while its copies are made: placeholder tiles.
	await a.api.patch(`/albums/${a.albumId}`, { watermarkId: a.watermarkId, downloadMode: 'off' });
	await visitor.reload();
	await expect(visitor.getByRole('button', { name: /\(preparing\)/ }).first()).toBeVisible();
	await checkPhone(visitor, 'gallery-preparing');
	await visitor.context().close();
});

test('every Phase 2 photographer screen works on a phone', async ({ page, request }) => {
	test.setTimeout(240_000);
	const a = await album(page, request);
	// A client's favourites list, so the album page shows the panel.
	const key = a.path.slice(-8);
	const [first] = (
		(await (await request.get(`/api/v1/galleries/${key}/photos`)).json()) as {
			photos: { id: string }[];
		}
	).photos;
	await request.put(`/api/v1/galleries/${key}/favourites/${first.id}`, {
		data: { name: 'Ann Smith' }
	});
	await a.api.patch(`/albums/${a.albumId}`, { watermarkId: a.watermarkId });

	await page.setViewportSize(PHONE);
	await signInWithCode(page, a.email);

	// Branding: the watermark list, and the form with its sample.
	await page.goto('/account/branding');
	const marks = page.getByRole('region', { name: 'Watermarks' });
	await marks.getByRole('button', { name: 'Edit Proof' }).click();
	await expect(marks.getByTestId('watermark-sample')).toBeVisible();
	await checkPhone(page, 'branding-watermark');

	// Album page: favourites, watermark progress, expiry with a date.
	await page.goto(`/albums/${a.albumId}`);
	await expect(page.getByRole('region', { name: 'Favourites' })).toBeVisible();
	await expect(page.getByText(/Watermarking|watermarked/)).toBeVisible();
	await page.getByRole('group', { name: 'Expiry' }).getByLabel('On a date').check();
	await expect(page.getByRole('group', { name: 'Expiry' }).getByRole('status')).toContainText(
		'Saved'
	);
	await checkPhone(page, 'album-phase2');

	// The editor's last step: watermark and expiry.
	await page.goto(`/albums/${a.albumId}/design?step=actions`);
	await expect(page.getByLabel('Watermark')).toHaveValue(a.watermarkId);
	await checkPhone(page, 'editor-actions-phase2');

	// Dashboard with an expiring album.
	await page.goto('/dashboard');
	await expect(page.getByText(/Expires/)).toBeVisible();
	await checkPhone(page, 'dashboard-expiry');
});

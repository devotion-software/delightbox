import { mkdirSync } from 'node:fs';
import { E2E } from './env.ts';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
	adminAccount,
	apiToken,
	checkOnPhone,
	createAccount,
	query,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { makePhoto } from './photos.ts';
import { client, sendAll } from './upload-api.ts';

// Phase 3 checks (docs/PHASES.md): every screen Phase 3 added, in the state a photographer,
// visitor or admin would see it, works on a phone. Billing arithmetic, Stripe, limits, admin
// actions and deletion are tested in their own files. Screenshots go to test-results/phase3/.

const SHOTS = 'test-results/phase3';
mkdirSync(SHOTS, { recursive: true });
const PHONE = { width: 360, height: 740 };
const checkPhone = (page: Page, name: string) => checkOnPhone(page, `${SHOTS}/phone-${name}.png`);

test.beforeEach(() => resetRateLimits());

async function publishedAlbum(page: Page, request: APIRequestContext, studio: string) {
	const account = await createAccount(studio);
	const api = client(request, await apiToken(account.email));
	const res = await api.post('/albums', { title: `${studio} wedding` });
	const albumId = ((await res.json()) as { album: { id: string } }).album.id;
	const photo = await makePhoto(page, 'Leaf.jpg', { width: 1200, height: 800, gps: false });
	const up = await sendAll(api, albumId, photo, photo, { width: 1200, height: 800 });
	await api.post(`/albums/${albumId}/uploads/${up.photoId}/complete`);
	const published = await api.post(`/albums/${albumId}/publish`);
	const { galleryPath } = (await published.json()) as { galleryPath: string };
	const [{ id }] = await query<{ id: string }>(
		'SELECT p.id FROM photographer p JOIN user u ON u.id = p.user_id WHERE u.email = ?',
		[account.email]
	);
	return { ...account, id, api, albumId, path: galleryPath };
}

test('every Phase 3 photographer screen works on a phone', async ({ page, request }) => {
	const a = await publishedAlbum(page, request, 'Phone Billing');
	await a.api.patch('/me/billing', { capPence: 500 });
	await page.setViewportSize(PHONE);
	await signInWithCode(page, a.email);

	await page.goto('/account/billing');
	await expect(page.getByRole('heading', { name: 'Billing' })).toBeVisible();
	await checkPhone(page, 'billing');

	await page.goto('/account/delete');
	await checkPhone(page, 'delete');
	await page.getByRole('button', { name: 'Email me a code' }).click();
	await expect(page.getByLabel('Code')).toBeVisible();
	await checkPhone(page, 'delete-code');
});

test('reporting a gallery works on a phone', async ({ page, request }) => {
	const a = await publishedAlbum(page, request, 'Phone Report');
	await page.setViewportSize(PHONE);
	await page.goto(a.path);
	await page.getByRole('link', { name: 'Report this gallery' }).click();
	await checkPhone(page, 'report');
	await page.getByRole('button', { name: 'Send report' }).click();
	await expect(page.getByText('Choose what the problem is')).toBeVisible();
	await checkPhone(page, 'report-errors');
	await page.getByLabel('Copyright').check();
	await page
		.getByLabel('What did you see? Which photos?')
		.fill('These photos are mine, not theirs.');
	await page.getByRole('button', { name: 'Send report' }).click();
	await expect(page.getByText(/Thank you/)).toBeVisible();
	await checkPhone(page, 'report-sent');
});

test('every admin screen works on a phone', async ({ page, request }) => {
	const a = await publishedAlbum(page, request, 'Phone Admin');
	await request.post(`/report/${a.path.slice(-8)}`, {
		form: { category: 'other', details: 'Checking the admin screens on a phone.' },
		headers: { origin: new URL(a.path, E2E.origin).origin }
	});
	const [{ id: reportId }] = await query<{ id: string }>(
		'SELECT id FROM content_report WHERE photographer_id = ? ORDER BY created_at DESC LIMIT 1',
		[a.id]
	);
	const admin = await adminAccount();
	await page.setViewportSize(PHONE);
	await signInWithCode(page, admin.email);

	for (const [name, path] of [
		['admin-accounts', '/admin'],
		['admin-account', `/admin/accounts/${a.id}`],
		['admin-reports', '/admin/reports'],
		['admin-report', `/admin/reports/${reportId}`],
		['admin-report-photos', `/admin/reports/${reportId}?photos=1`],
		['admin-invites', '/admin/invites']
	]) {
		await page.goto(path);
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await checkPhone(page, name);
	}
});

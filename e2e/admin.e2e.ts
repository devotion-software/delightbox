import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
	adminAccount,
	apiToken,
	createAccount,
	expectAccessible,
	query,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { makePhoto } from './photos.ts';
import { client, sendAll } from './upload-api.ts';

// The platform admin (step 24): who may open it, reports, takedowns, suspensions and invites.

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
	return { api, email: account.email, albumId, path: galleryPath, studio };
}

test('only admins can open the admin area', async ({ page }) => {
	await page.goto('/admin');
	await expect(page).toHaveURL(/\/signin\?next=%2Fadmin/);

	// Signing in from there goes back to /admin, which a non-admin cannot see.
	const someone = await createAccount('Not An Admin');
	await signInWithCode(page, someone.email, '/admin');
	await page.goto('/dashboard');
	await page.getByRole('button', { name: 'Account' }).click();
	await expect(page.getByRole('link', { name: 'Security' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Admin', exact: true })).toHaveCount(0);
	for (const path of ['/admin', '/admin/reports', '/admin/invites']) {
		const res = await page.goto(path);
		expect(res?.status(), path).toBe(404);
	}
	// Actions are refused too, not only pages.
	const post = await page.request.post('/admin/invites?/create', {
		form: { uses: '1', days: '1', note: 'sneaky' },
		headers: { origin: new URL(page.url()).origin }
	});
	expect(post.status()).toBe(404);
});

test('a visitor reports a gallery; the admin looks, takes it down and resolves it', async ({
	page,
	request
}) => {
	const a = await publishedAlbum(page, request, 'Reported Studio');

	await page.goto(a.path);
	await page.getByRole('link', { name: 'Report this gallery' }).click();
	await expect(page.getByRole('heading', { name: 'Report a gallery' })).toBeVisible();
	await expectAccessible(page);
	await page.getByRole('button', { name: 'Send report' }).click();
	await expect(page.getByText('Choose what the problem is')).toBeVisible();
	await page.getByLabel('Privacy (a photo of me or my child)').check();
	await page
		.getByLabel('What did you see? Which photos?')
		.fill('A photo of my son, taken without asking.');
	await page.getByRole('button', { name: 'Send report' }).click();
	await expect(page.getByRole('status')).toContainText('Thank you');

	const admin = await adminAccount();
	await page.context().clearCookies();
	await signInWithCode(page, admin.email);
	// Admins reach the admin area from the Account menu.
	await page.goto('/dashboard');
	await page.getByRole('button', { name: 'Account' }).click();
	await page.getByRole('link', { name: 'Admin', exact: true }).click();
	await page.waitForURL('/admin');
	await page.goto('/admin/reports');
	await expectAccessible(page);
	await page
		.getByRole('link', { name: `Privacy (a photo of me or my child): “${a.studio} wedding”` })
		.first()
		.click();
	await expect(page.getByText('A photo of my son, taken without asking.')).toBeVisible();
	await page.getByRole('link', { name: "Show the album's photos" }).click();
	await expect(page.getByRole('img', { name: 'Leaf.jpg' })).toBeVisible();
	await expectAccessible(page);

	await page.getByLabel(/Reason for taking it down/).fill('Removed at a parent’s request');
	await page.getByRole('button', { name: 'Take down album' }).click();
	await expect(page.getByText(/This album was taken down/)).toBeVisible();
	await page.getByLabel(/Note on what was decided/).fill('Taken down');
	await page.getByRole('button', { name: 'Mark resolved' }).click();
	await expect(page.getByText(/resolved .* by admin@/)).toBeVisible();

	// The gallery no longer opens; the photographer sees why and cannot share it.
	expect((await request.get(a.path)).status()).toBe(404);
	const album = (await (await a.api.get(`/albums/${a.albumId}`)).json()) as {
		album: { takenDown: { reason: string } | null };
	};
	expect(album.album.takenDown?.reason).toBe('Removed at a parent’s request');
	const send = await a.api.post(`/albums/${a.albumId}/send`, { recipients: ['x@example.com'] });
	expect(send.status()).toBe(409);
});

test('the admin suspends an account and lifts it again', async ({ page, request }) => {
	const a = await publishedAlbum(page, request, 'Suspended Studio');
	const [{ id }] = await query<{ id: string }>(
		'SELECT p.id FROM photographer p JOIN user u ON u.id = p.user_id WHERE u.email = ?',
		[a.email]
	);
	const admin = await adminAccount();
	await signInWithCode(page, admin.email);
	await page.goto('/admin?show=all');
	await page.getByRole('link', { name: 'Suspended Studio' }).first().click();
	await expect(page).toHaveURL(new RegExp(`/admin/accounts/${id}`));
	await page.goto(`/admin/accounts/${id}`);
	await expectAccessible(page);
	await page.getByLabel(/Reason \(kept in the record and shown/).fill('Bill unpaid for 30 days');
	await page.getByRole('button', { name: 'Suspend account' }).click();
	await expect(page.getByText(/Suspended .*Reason: Bill unpaid for 30 days/)).toBeVisible();
	expect((await request.get(a.path)).status()).toBe(404);

	const me = (await (await a.api.get('/me')).json()) as {
		photographer: { suspended: { reason: string } | null };
	};
	expect(me.photographer.suspended?.reason).toBe('Bill unpaid for 30 days');

	await page
		.getByRole('region', { name: 'Account', exact: true })
		.getByLabel('Reason (kept in the record)')
		.fill('Paid');
	await page.getByRole('button', { name: 'Lift suspension' }).click();
	await expect(page.getByRole('button', { name: 'Suspend account' })).toBeVisible();
	expect((await request.get(a.path)).status()).toBe(200);
	await expect(page.getByText(/Suspended the account: Bill unpaid/)).toBeVisible();
	await expect(page.getByText(/Lifted the suspension: Paid/)).toBeVisible();
});

test('the admin makes and revokes an invite code', async ({ page }) => {
	const admin = await adminAccount();
	await signInWithCode(page, admin.email);
	await page.goto('/admin/invites');
	const note = `Beta ${Date.now()}`;
	await page.getByLabel('Note (who it is for)').fill(note);
	await page.getByRole('button', { name: 'Make a code' }).click();
	await expect(page.getByTestId('new-invite')).toHaveText(/^[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
	await expectAccessible(page);
	const row = page.getByRole('row', { name: new RegExp(note) });
	await row.getByRole('button', { name: /Revoke/ }).click();
	await expect(row.getByText('Not usable')).toBeVisible();
});

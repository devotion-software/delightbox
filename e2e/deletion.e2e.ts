import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { E2E } from './env.ts';
import {
	apiToken,
	createAccount,
	emailedCode,
	expectAccessible,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { makePhoto } from './photos.ts';
import { client, sendAll } from './upload-api.ts';

// Account deletion (step 25): from the Security page with an emailed code, and through the API.

test.beforeEach(() => resetRateLimits());

async function publishedAlbum(page: Page, request: APIRequestContext, studio: string) {
	const account = await createAccount(studio);
	const token = await apiToken(account.email);
	const api = client(request, token);
	const res = await api.post('/albums', { title: `${studio} wedding` });
	const albumId = ((await res.json()) as { album: { id: string } }).album.id;
	const photo = await makePhoto(page, 'Leaf.jpg', { width: 1200, height: 800, gps: false });
	const up = await sendAll(api, albumId, photo, photo, { width: 1200, height: 800 });
	await api.post(`/albums/${albumId}/uploads/${up.photoId}/complete`);
	const published = await api.post(`/albums/${albumId}/publish`);
	const { galleryPath } = (await published.json()) as { galleryPath: string };
	return { ...account, api, token, path: galleryPath };
}

/** Subjects of emails sent to this address since `after`, from Mailpit. */
async function subjectsTo(email: string, after: number) {
	const res = await fetch(
		`${E2E.mailpitUrl}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`
	);
	const body = (await res.json()) as { messages: { Subject: string; Created: string }[] };
	return body.messages.filter((m) => Date.parse(m.Created) >= after).map((m) => m.Subject);
}

test('a photographer deletes their account with an emailed code', async ({ page, request }) => {
	const a = await publishedAlbum(page, request, 'Leaving Light');
	await signInWithCode(page, a.email);
	await page.goto('/account/security');
	await page.getByRole('link', { name: 'Delete account…' }).click();
	await expect(page.getByRole('heading', { name: 'Delete your account' })).toBeVisible();
	await expect(page.getByText('1 album and 1 photo')).toBeVisible();
	await expectAccessible(page);

	const sentAfter = Date.now() - 1000;
	await page.getByRole('button', { name: 'Email me a code' }).click();
	await expect(page.getByRole('status')).toContainText('emailed you a code');
	const code = await emailedCode(a.email, sentAfter);
	await page.getByLabel('Code').fill(code === '000000' ? '111111' : '000000');
	await page.getByRole('button', { name: 'Delete my account for good' }).click();
	await expect(page.getByText('That code is wrong or has expired')).toBeVisible();
	await expectAccessible(page);
	expect((await request.get(a.path)).status()).toBe(200);

	await page.getByLabel('Code').fill(code);
	await page.getByRole('button', { name: 'Delete my account for good' }).click();
	await page.waitForURL(/\/signin\?deleted/);
	await expect(page.getByRole('status')).toContainText('Your account has been deleted');

	expect((await request.get(a.path)).status()).toBe(404);
	expect((await a.api.get('/me')).status()).toBe(401);
	await page.goto('/dashboard');
	await expect(page).toHaveURL(/\/signin/);
	await expect
		.poll(() => subjectsTo(a.email, sentAfter), { timeout: 15_000 })
		.toContain('Your Delightbox account has been deleted');
});

test('the API deletes an account with the code, and refuses without it', async ({ request }) => {
	const account = await createAccount('API Leaver');
	const api = client(request, await apiToken(account.email));

	const preview = await api.get('/me/deletion');
	expect(await preview.json()).toMatchObject({ albums: 0, photos: 0, refusal: null });

	const sentAfter = Date.now() - 1000;
	expect((await api.post('/me/deletion')).status()).toBe(202);
	// One code a minute.
	expect((await api.post('/me/deletion')).status()).toBe(429);
	const code = await emailedCode(account.email, sentAfter);

	expect((await api.delete('/me', { code: '12' })).status()).toBe(400);
	expect((await api.delete('/me', {})).status()).toBe(400);
	expect((await api.delete('/me', { code })).status()).toBe(204);
	expect((await api.get('/me')).status()).toBe(401);
});

import { expect, test } from '@playwright/test';
import { ukToday } from '../src/lib/expiry.ts';
import {
	apiToken,
	createAccount,
	expectAccessible,
	query,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { makePhoto } from './photos.ts';
import { client } from './upload-api.ts';

// Storage billing (step 21): the Billing page, the dashboard's estimate, and the cost shown
// when photos are chosen for upload. Samples are put in directly (the task runs hourly).

test.beforeEach(() => resetRateLimits());

const GB = 1_000_000_000;

test('billing shows this month, past months and the cost of an upload', async ({
	page,
	request
}) => {
	const account = await createAccount('Willow Studio');
	const api = client(request, await apiToken(account.email));
	const [{ photographer_id: pid }] = await query<{ photographer_id: string }>(
		'SELECT p.id AS photographer_id FROM photographer p JOIN user u ON u.id = p.user_id WHERE u.email = ?',
		[account.email]
	);

	// 40 GB on every day of the month so far, and all of last month.
	const today = ukToday();
	const [y, m, d] = today.split('-').map(Number);
	const last = new Date(Date.UTC(y, m - 1, 0));
	const lastMonth = last.toISOString().slice(0, 7);
	const days: string[] = [];
	for (let i = 1; i <= last.getUTCDate(); i++)
		days.push(`${lastMonth}-${String(i).padStart(2, '0')}`);
	for (let i = 1; i < d; i++) days.push(`${today.slice(0, 7)}-${String(i).padStart(2, '0')}`);
	for (const day of days)
		await query(
			'INSERT INTO usage_snapshot (photographer_id, day, bytes, taken_at) VALUES (?, ?, ?, NOW(3))',
			[pid, day, 40 * GB]
		);
	await query('UPDATE photographer SET created_at = ? WHERE id = ?', [
		new Date(Date.UTC(y, m - 2, 1)),
		pid
	]);

	const billing = (await (await api.get('/me/billing')).json()) as {
		current: { estimatePence: number; daysSoFar: number; storedBytes: number };
		months: { month: string; averageBytes: number; pence: number }[];
	};
	expect(billing.months[0]).toMatchObject({ month: lastMonth, averageBytes: 40 * GB, pence: 195 });
	expect(billing.current.daysSoFar).toBe(d);
	expect(billing.current.storedBytes).toBe(0);
	const preview = await api.get(`/me/billing/preview?bytes=${6.8 * GB}`);
	// Nothing stored now: 6.8 GB crosses the free 1 GB, so it costs the £1 minimum.
	expect(await preview.json()).toMatchObject({ monthlyPence: 100 });
	expect((await api.get('/me/billing/preview?bytes=-1')).status()).toBe(400);

	await signInWithCode(page, account.email);
	await page.goto('/dashboard');
	const estimate = `£${(billing.current.estimatePence / 100).toFixed(2)}`;
	// The estimate is in the Account menu, next to the Billing link (18 Dec 2026).
	await page.getByRole('button', { name: 'Account' }).click();
	const menu = page.locator('#account-menu');
	await expect(menu).toContainText(estimate);
	await menu.getByRole('link', { name: 'Billing' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Billing' })).toBeVisible();
	const past = page.getByRole('row', { name: new RegExp(`40 GB £1.95`) });
	await expect(past).toBeVisible();
	// Card payments are off in the test server: nothing can be charged.
	await expect(page.getByText("Card payments aren't switched on yet.")).toBeVisible();
	expect((await api.post('/me/billing/card')).status()).toBe(409);
	const webhook = await request.post('/api/stripe/webhook', { data: '{}' });
	expect(webhook.status()).toBe(404);
	await expectAccessible(page);

	// Choosing photos shows what they add (nothing here: stored now is under 1 GB).
	const { album } = (await (await api.post('/albums', { title: 'Costs' })).json()) as {
		album: { id: string };
	};
	await page.goto(`/albums/${album.id}`);
	const photo = await makePhoto(page, 'Cost.jpg', { gps: false });
	await page.getByLabel('Photos and files to upload').setInputFiles({
		name: photo.name,
		mimeType: photo.mimeType,
		buffer: photo.buffer
	});
	await expect(page.getByTestId('upload-cost')).toContainText('1 photo');
	await expect(page.getByTestId('upload-cost')).toContainText('stays within your free storage.');
});

test('a spending limit pauses new uploads, and removing it lets them carry on', async ({
	page,
	request
}) => {
	const account = await createAccount('Limit Studio');
	const api = client(request, await apiToken(account.email));
	const { album } = (await (await api.post('/albums', { title: 'Limited' })).json()) as {
		album: { id: string };
	};
	const [{ id: pid }] = await query<{ id: string }>(
		'SELECT p.id FROM photographer p JOIN user u ON u.id = p.user_id WHERE u.email = ?',
		[account.email]
	);
	await signInWithCode(page, account.email);

	// One photo uploaded, then made to look like 30 GB (£1.45 a month).
	await page.goto(`/albums/${album.id}`);
	const choose = async (name: string) => {
		const photo = await makePhoto(page, name, { gps: false });
		await page.getByLabel('Photos and files to upload').setInputFiles({
			name: photo.name,
			mimeType: photo.mimeType,
			buffer: photo.buffer
		});
	};
	await choose('First.jpg');
	await expect(page.getByText('Uploaded', { exact: true })).toBeVisible({ timeout: 30_000 });
	await query('UPDATE photo SET original_bytes = ? WHERE photographer_id = ?', [30 * GB, pid]);

	// A £1 limit: under what is stored, so new uploads pause at once.
	await page.goto('/account/billing');
	await page.getByLabel('Monthly limit (£)').fill('1');
	await page.getByRole('button', { name: 'Save limit' }).click();
	await expect(page.getByText('Limit set to £1.00 a month.')).toBeVisible();
	await expect(page.getByTestId('uploads-paused')).toContainText('over your £1.00 limit');
	await expectAccessible(page);
	const refused = await api.post(`/albums/${album.id}/uploads`, {
		filename: 'api.jpg',
		originalBytes: 1000,
		previewBytes: 100,
		thumbBytes: 100,
		width: 10,
		height: 10,
		fingerprint: 'api'
	});
	expect(refused.status()).toBe(409);
	expect(await refused.json()).toMatchObject({ error: 'spending_cap' });

	// The preview says so before sending (the uploader shows it unless the server's refusal
	// arrives first); the server refuses and the queue pauses.
	const preview = (await (await api.get('/me/billing/preview?bytes=1000')).json()) as {
		block: { code: string; message: string } | null;
	};
	expect(preview.block).toMatchObject({ code: 'spending_cap' });
	await page.goto(`/albums/${album.id}`);
	await choose('Second.jpg');
	const alert = page.getByRole('alert').filter({ hasText: 'over your £1.00 limit' });
	await expect(alert).toBeVisible();
	await expect(page.getByText('Paused: see billing')).toBeVisible();

	// Remove the limit; Try again sends it.
	await page.goto('/account/billing');
	await page.getByRole('button', { name: 'Remove limit' }).click();
	await expect(page.getByText('Limit removed.')).toBeVisible();
	await expect(page.getByTestId('uploads-paused')).toHaveCount(0);
	await page.goto(`/albums/${album.id}`);
	await choose('Third.jpg');
	await expect(page.getByTestId('upload-warning')).toHaveCount(0);
	await expect(page.getByText('Uploaded', { exact: true })).toBeVisible({ timeout: 30_000 });
});

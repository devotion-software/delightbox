import { expect, test } from '@playwright/test';

test('home page renders', async ({ page }) => {
	await page.goto('/');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Delightbox');
});

test('health check reports the database', async ({ request }) => {
	const res = await request.get('/api/v1/health');
	expect(res.status()).toBe(200);
	expect(await res.json()).toEqual({ status: 'ok', database: 'ok' });
});

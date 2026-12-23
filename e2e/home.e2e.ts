import { expect, test } from '@playwright/test';
import pkg from '../package.json' with { type: 'json' };
import { E2E } from './env.ts';
import { checkOnPhone } from './helpers.ts';

test('home page: choosing a look restyles it, and the price is the real bill', async ({ page }) => {
	await page.goto('/');
	await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
	const background = () =>
		page.locator('.home').evaluate((el) => getComputedStyle(el).backgroundColor);
	expect(await background()).toBe('rgb(255, 255, 255)');
	for (const look of ['Editorial', 'Studio', 'Cinematic']) {
		await page.getByRole('radio', { name: look }).check();
		await expect(page.locator(`.home.${look.toLowerCase()}`)).toBeVisible();
		for (const [size, width, height] of [
			['computer', 1280, 900],
			['phone', 360, 740]
		] as const) {
			await page.setViewportSize({ width, height });
			await page.waitForTimeout(600); // the cross-fade
			await checkOnPhone(page, `test-results/home-${look.toLowerCase()}-${size}.png`);
		}
	}
	expect(await background()).toBe('rgb(18, 18, 18)');

	await expect(page.getByRole('status')).toContainText('£4.95 a month'); // 100 GB, as in the spec
	await page.getByLabel('Originals stored').fill('0');
	await expect(page.getByRole('status')).toContainText('Free');
	await page.getByRole('link', { name: 'Create an account' }).click();
	await expect(page).toHaveURL(/\/signup$/);
});

test('policy pages say they are drafts, and nothing links to them yet', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	for (const path of ['/terms', '/privacy', '/acceptable-use']) {
		await page.goto(path);
		await expect(page.getByText('Draft, not in force')).toBeVisible();
		await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
		await checkOnPhone(page, `test-results/legal${path.replace('/', '-')}.png`);
	}
	await page.goto('/');
	await expect(page.getByRole('link', { name: 'Terms' })).toHaveCount(0);
});

test('health check: ok for anyone, details only with the monitor token', async ({ request }) => {
	const res = await request.get('/api/v1/health');
	expect(res.status()).toBe(200);
	expect(res.headers()['cache-control']).toBe('no-store');
	expect(await res.json()).toEqual({ ok: true, status: 'ok' });

	const wrong = await request.get('/api/v1/health', {
		headers: { authorization: 'Bearer not-the-token' }
	});
	expect(await wrong.json()).toEqual({ ok: true, status: 'ok' });

	const detailed = await request.get('/api/v1/health', {
		headers: { authorization: `Bearer ${E2E.monitorToken}` }
	});
	expect(detailed.status()).toBe(200);
	expect(await detailed.json()).toMatchObject({
		format: 'devotion-monitor/1',
		ok: true,
		status: 'ok',
		app: 'delightbox',
		version: pkg.version,
		commit: E2E.commit,
		checks: { database: { ok: true, critical: true } }
	});
});

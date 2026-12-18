import { expect, test } from '@playwright/test';
import pkg from '../package.json' with { type: 'json' };
import { E2E } from './env.ts';

test('home page renders', async ({ page }) => {
	await page.goto('/');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Delightbox');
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

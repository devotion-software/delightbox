import { afterAll, describe, expect, it } from 'vitest';
import { testDataLayer } from '../src/lib/server/data/test-fixtures.ts';
import { createInvite } from './invite.js';

const env = testDataLayer();
afterAll(() => env.pool.end());

describe('scripts/invite.js', () => {
	it('makes codes the app accepts', async () => {
		const { code, expiresAt } = await createInvite(process.env.TEST_DATABASE_URL!, {
			uses: 2,
			days: 7
		});
		expect(code).toMatch(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
		expect(expiresAt.getTime() - Date.now()).toBeGreaterThan(6.9 * 86_400_000);
		env.clock.now = new Date();
		const ok = await env.data.signup.start({
			email: 'script@example.com',
			inviteCode: code,
			businessName: 'S'
		});
		expect(ok).toBe(true);
	});

	it('rejects silly values', async () => {
		await expect(
			createInvite(process.env.TEST_DATABASE_URL!, { uses: 0, days: 7 })
		).rejects.toThrow(/uses/);
	});
});

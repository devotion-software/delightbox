import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { rateLimit } from './schema.ts';
import { clearSystemTables, testDataLayer } from './test-fixtures.ts';

const env = testDataLayer();
afterAll(() => env.pool.end());
beforeEach(() => clearSystemTables(env.db));

const MIN = 60_000;
const rule = { dimension: 'ip', limit: 3, windowMs: 10 * MIN };
const hit = (value = '203.0.113.7', policy = 'test') =>
	env.data.rateLimits.hit(policy, [rule], { ip: value });

function at(iso: string) {
	env.clock.now = new Date(iso);
}

describe('rate limiter', () => {
	it('allows up to the limit, then refuses with a retry time', async () => {
		at('2026-12-15T10:00:00Z');
		for (let i = 0; i < 3; i++) expect(await hit()).toEqual({ allowed: true });
		const refused = await hit();
		expect(refused.allowed).toBe(false);
		// Window ends at 10:10; the estimate then still includes this window, so at least 10 min.
		if (!refused.allowed) expect(refused.retryAfterSeconds).toBeGreaterThanOrEqual(600);
	});

	it('counts the previous window in proportion, so a burst at the boundary is not doubled', async () => {
		at('2026-12-15T10:09:00Z');
		for (let i = 0; i < 3; i++) await hit('a');
		for (let i = 0; i < 3; i++) await hit('b');
		// 1 minute into the next window, 90% of the previous 3 still count: 1 + 2.7 > 3.
		at('2026-12-15T10:11:00Z');
		expect((await hit('a')).allowed).toBe(false);
		// 6 minutes in, 40% still counts: 1 + 1.2 <= 3.
		at('2026-12-15T10:16:00Z');
		expect(await hit('b')).toEqual({ allowed: true });
	});

	it('opens again once the old window has fully passed', async () => {
		at('2026-12-15T10:00:00Z');
		for (let i = 0; i < 5; i++) await hit();
		at('2026-12-15T10:21:00Z');
		expect(await hit()).toEqual({ allowed: true });
	});

	it('keeps keys and policies separate', async () => {
		at('2026-12-15T10:00:00Z');
		for (let i = 0; i < 4; i++) await hit('198.51.100.1');
		expect(await hit('198.51.100.2')).toEqual({ allowed: true });
		expect(await hit('198.51.100.1', 'other-policy')).toEqual({ allowed: true });
	});

	it('lets exactly the limit through when 50 requests arrive at once', async () => {
		at('2026-12-15T10:00:00Z');
		const results = await Promise.all(
			Array.from({ length: 50 }, () =>
				env.data.rateLimits.hit('burst', [{ ...rule, limit: 10 }], { ip: 'x' })
			)
		);
		expect(results.filter((r) => r.allowed)).toHaveLength(10);
	});

	it('refuses when any rule is over, reporting the longest wait', async () => {
		at('2026-12-15T10:00:00Z');
		const rules = [
			{ dimension: 'email', limit: 100, windowMs: 60 * MIN },
			{ dimension: 'ip', limit: 1, windowMs: 5 * MIN }
		];
		const values = { email: 'a@example.com', ip: '1.2.3.4' };
		expect(await env.data.rateLimits.hit('multi', rules, values)).toEqual({ allowed: true });
		const second = await env.data.rateLimits.hit('multi', rules, values);
		expect(second).toEqual({ allowed: false, retryAfterSeconds: 300 });
	});

	it('stores only hashes, never the email or IP', async () => {
		at('2026-12-15T10:00:00Z');
		await env.data.rateLimits.hit('privacy', [{ dimension: 'email', limit: 5, windowMs: MIN }], {
			email: 'secret-person@example.com'
		});
		const rows = await env.db.select().from(rateLimit);
		expect(JSON.stringify(rows)).not.toContain('secret-person');
		expect(rows[0].keyHash).toMatch(/^[0-9a-f]{64}$/);
	});

	it('purges windows that can no longer matter', async () => {
		at('2026-12-15T10:00:00Z');
		await hit();
		at('2026-12-15T10:19:59Z');
		expect(await env.data.rateLimits.purgeExpired()).toBe(0);
		at('2026-12-15T10:20:01Z');
		expect(await env.data.rateLimits.purgeExpired()).toBe(1);
	});

	it('throws if a dimension value is missing, rather than silently not limiting', async () => {
		await expect(env.data.rateLimits.hit('x', [rule], {})).rejects.toThrow(/missing ip/);
	});
});

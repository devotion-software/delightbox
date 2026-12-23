import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MAX_API_KEYS } from './api-keys.ts';
import { ConflictError, InvalidInputError } from './errors.ts';
import { photographer } from './schema.ts';
import { makeAccount, testDataLayer } from './test-fixtures.ts';
import { sha256 } from '../secrets.ts';

// API keys (22 Dec 2026). Tenancy is in isolation.db.test.ts; what a key reaches is in
// ../api-keys.spec.ts and e2e/api-keys.e2e.ts.

const env = testDataLayer();
afterAll(() => env.pool.end());

let a: Awaited<ReturnType<typeof makeAccount>>;
beforeAll(async () => {
	a = await makeAccount(env, 'Key Studio');
});

const key = (n: string) => ({
	name: `Key ${n}`,
	tokenHash: sha256(`${a.id}-${n}`),
	lastFour: 'wxyz'
});

describe('API keys', () => {
	it('finds the photographer by hash, notes the use, and stops when deleted', async () => {
		const made = await a.me.apiKeys.create(key('one'));
		expect(await env.data.findApiKey(key('one').tokenHash)).toEqual({
			id: made.id,
			photographerId: a.id
		});
		const used = async () => (await a.me.apiKeys.list()).find((k) => k.id === made.id)?.lastUsedAt;
		const first = env.clock.now;
		expect(await used()).toEqual(first);

		// Written again only once it is a few minutes stale.
		env.clock.now = new Date(first.getTime() + 60_000);
		await env.data.findApiKey(key('one').tokenHash);
		expect(await used()).toEqual(first);
		env.clock.now = new Date(first.getTime() + 6 * 60_000);
		await env.data.findApiKey(key('one').tokenHash);
		expect(await used()).toEqual(env.clock.now);

		await a.me.apiKeys.delete(made.id);
		expect(await env.data.findApiKey(key('one').tokenHash)).toBeNull();
	});

	it('never lists the hash', async () => {
		for (const k of await a.me.apiKeys.list()) expect(k).not.toHaveProperty('tokenHash');
	});

	it('stops working while the account is suspended', async () => {
		await a.me.apiKeys.create(key('two'));
		const suspend = (at: Date | null) =>
			env.db.update(photographer).set({ suspendedAt: at }).where(eq(photographer.id, a.id));
		await suspend(env.clock.now);
		expect(await env.data.findApiKey(key('two').tokenHash)).toBeNull();
		await suspend(null);
		expect(await env.data.findApiKey(key('two').tokenHash)).not.toBeNull();
	});

	it('needs a name, and stops at the limit', async () => {
		await expect(a.me.apiKeys.create({ ...key('x'), name: '  ' })).rejects.toThrow(
			InvalidInputError
		);
		const have = (await a.me.apiKeys.list()).length;
		for (let i = have; i < MAX_API_KEYS; i++) await a.me.apiKeys.create(key(`fill${i}`));
		await expect(a.me.apiKeys.create(key('over'))).rejects.toThrow(ConflictError);
	});
});

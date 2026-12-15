import { getAuthTables } from 'better-auth/db';
import { getTableColumns } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import * as schema from '../data/schema.ts';
import { testAuth } from './test-auth.ts';

// Our schema writes out Better Auth's tables by hand. If an upgrade adds a field, this fails
// before Better Auth does at runtime.
describe('Better Auth tables', () => {
	it('have every field Better Auth and its plugins expect', async () => {
		const { auth, env } = testAuth();
		await env.pool.end();
		const tables = getAuthTables(auth.options);
		const ours = schema as unknown as Record<string, Parameters<typeof getTableColumns>[0]>;
		const missing: string[] = [];
		for (const [key, table] of Object.entries(tables)) {
			if (key === 'rateLimit') continue; // Better Auth's limiter is off (create.ts)
			const columns = ours[table.modelName]
				? Object.keys(getTableColumns(ours[table.modelName]))
				: [];
			if (!columns.length) missing.push(`table ${table.modelName}`);
			for (const field of Object.keys(table.fields)) {
				if (columns.length && !columns.includes(field)) missing.push(`${table.modelName}.${field}`);
			}
		}
		expect(missing).toEqual([]);
	});
});

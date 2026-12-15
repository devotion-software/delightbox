import { drizzleAdapter } from '@better-auth/drizzle-adapter';
import type { Db } from './db.ts';
import { account, passkey, session, user, verification } from './schema.ts';

/**
 * Better Auth's database access. Lives in the data layer so the tenancy lint rule still holds:
 * Better Auth only ever sees its own five tables, never photographer data.
 */
export const authDatabase = (db: Db) =>
	drizzleAdapter(db, {
		provider: 'mysql',
		schema: { user, session, account, verification, passkey }
	});

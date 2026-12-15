import { drizzle } from 'drizzle-orm/mysql2';
import mysql from 'mysql2/promise';
import * as schema from './schema.ts';

// Only files in src/lib/server/data may import this (enforced by ESLint). Everything else
// goes through the data layer, which requires a photographer ID (step 3).
export function createDb(url: string) {
	const pool = mysql.createPool({
		uri: url,
		connectionLimit: 10,
		// Store and read DATETIME values as UTC regardless of server or container time zone.
		timezone: 'Z'
	});
	const db = drizzle({ client: pool, schema, mode: 'default' });
	return { db, pool };
}

export type Db = ReturnType<typeof createDb>['db'];

/** Throws if the database cannot be reached. */
export async function ping(db: Db): Promise<void> {
	await db.execute('SELECT 1');
}

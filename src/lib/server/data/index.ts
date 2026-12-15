import { DATABASE_URL } from '$app/env/private';
import { createDb, ping } from './db.ts';

// One pool for the whole server process.
const { db } = createDb(DATABASE_URL);

export async function checkDatabase(): Promise<boolean> {
	try {
		await ping(db);
		return true;
	} catch {
		return false;
	}
}

import { DATABASE_URL } from '$app/env/private';
import { createDb, ping } from './db.ts';
import { createDataLayer } from './layer.ts';

// One pool and one data layer for the whole server process.
const { db, pool } = createDb(DATABASE_URL);
const data = createDataLayer({ db, now: () => new Date() });

export const { forPhotographer, createPhotographer, findGalleryByKey, rateLimits, emailOutbox } =
	data;
export { NotFoundError, InvalidInputError } from './errors.ts';
export type { PhotographerData } from './layer.ts';

export async function checkDatabase(): Promise<boolean> {
	try {
		await ping(db);
		return true;
	} catch {
		return false;
	}
}

/** Closes the pool at shutdown; an open pool would keep the process alive. */
export const closeDatabase = () => pool.end();

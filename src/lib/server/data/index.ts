import { DATABASE_URL } from '$app/env/private';
import { createDb, ping } from './db.ts';
import { authDatabase as adapterFor } from './auth-adapter.ts';
import { createDataLayer } from './layer.ts';

// One pool and one data layer for the whole server process.
const { db, pool } = createDb(DATABASE_URL);
const data = createDataLayer({ db, now: () => new Date() });

export const {
	forPhotographer,
	createPhotographer,
	findApiKey,
	findGalleryByKey,
	findPortfolio,
	isCurrentLogo,
	isCurrentFont,
	clientAccess,
	clientFavourites,
	signup,
	rateLimits,
	emailOutbox,
	housekeeping,
	stripeRecords,
	stripeEvents,
	sellerAccounts,
	clientOrders,
	admin,
	contentReports
} = data;

/** Better Auth's adapter on the shared pool (src/lib/server/auth). */
export const authDatabase = adapterFor(db);
export { NotFoundError, InvalidInputError, ConflictError } from './errors.ts';
export {
	MAX_ORIGINAL_BYTES,
	PART_BYTES,
	partBytesFor,
	SINGLE_UPLOAD_MAX_BYTES,
	type StartUploadInput
} from './uploads.ts';
export { MAX_PRINT_JPEG_BYTES, type StartPrintJpegInput } from './print-jpegs.ts';
export { RESTORE_WINDOW_DAYS } from './context.ts';
export type { PhotographerData } from './layer.ts';
export type { Housekeeping } from './housekeeping.ts';
export { DEFAULT_EMAIL_MESSAGE, DEFAULT_EMAIL_SUBJECT } from './photographer.ts';
export { MAX_API_KEYS } from './api-keys.ts';
export { ACCESS_MODES, MAX_INVITES, type AccessMode } from './access.ts';

export async function checkDatabase(): Promise<boolean> {
	try {
		await ping(db);
		return true;
	} catch {
		return false;
	}
}

/** Throws with the database's own error when it is unreachable (for the status endpoint). */
export const pingDatabase = () => ping(db);

/** Closes the pool at shutdown; an open pool would keep the process alive. */
export const closeDatabase = () => pool.end();
export { FONT_FALLBACK, MAX_FONTS } from './fonts.ts';
export { MAX_LISTS_PER_ALBUM, type ListOwner } from './favourites.ts';
export {
	MAX_WATERMARKS,
	type WatermarkChange,
	type WatermarkInput,
	type WatermarkRow
} from './watermarks.ts';

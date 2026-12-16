import { APP_NAME, ORIGIN } from '$app/env/private';
import { deletedForGoodAt, expiryDay, longDate, ukToday } from '../expiry.ts';
import { sendEmail } from './email/index.ts';
import { expiryWarningEmail } from './email/templates.ts';
import type { ExpiryWarning } from './jobs/tasks.ts';

/** Queues an expiry warning to the photographer (step 20), linking to the album page. */
export async function sendExpiryWarning(w: ExpiryWarning) {
	const email = expiryWarningEmail({
		appName: APP_NAME,
		album: w.title,
		lastDay: longDate(expiryDay(w.expiresAt)),
		// Deleted in the first hour of this UK day.
		deletedOn: longDate(ukToday(deletedForGoodAt(w.expiresAt))),
		url: `${ORIGIN}/albums/${w.albumId}`
	});
	await sendEmail({
		kind: 'expiry_warning',
		priority: 1,
		to: w.email,
		...email,
		photographerId: w.photographerId
	});
}

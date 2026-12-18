import * as data from '../data/index.ts';
import { storage } from '../storage/index.ts';
import { createScheduler } from './scheduler.ts';
import { sendExpiryWarning } from '../expiry-warnings.ts';
import { makeCopies } from '../watermarks.ts';
import { orders, stripeBilling } from '../stripe.ts';
import { createTasks } from './tasks.ts';
import * as Sentry from '@sentry/sveltekit';
import { reportError } from '../report-error.ts';

// The app's background tasks (step 8b), started from hooks.server.ts.

const tasks = createTasks({
	data,
	storage,
	makeWatermarkCopies: makeCopies,
	sendExpiryWarning,
	settleCheckouts: () => orders.settleAbandoned()
});

const scheduler = createScheduler({
	housekeeping: data.housekeeping,
	// Logged by the scheduler already; this sends it to Sentry too.
	onError: (error, where) =>
		Sentry.withScope((scope) => {
			scope.setTag('source', 'jobs');
			scope.setTag('task', where);
			Sentry.captureException(error);
		}),
	tasks: [
		{
			name: 'delete-queued-files',
			schedule: { everyMinutes: 1 },
			maxMinutes: 10,
			run: (timeLeft) => tasks.deleteQueuedFiles(timeLeft)
		},
		{
			name: 'purge-expired-albums',
			schedule: { everyMinutes: 60 },
			maxMinutes: 20,
			run: (timeLeft) => tasks.purgeExpiredAlbums(timeLeft)
		},
		{
			name: 'cancel-abandoned-uploads',
			schedule: { everyMinutes: 60 },
			maxMinutes: 20,
			run: (timeLeft) => tasks.cancelAbandonedUploads(timeLeft)
		},
		{
			name: 'remove-expired-records',
			schedule: { everyMinutes: 60 },
			maxMinutes: 10,
			run: () => tasks.removeExpiredRecords()
		},
		{
			// Every minute: clients of a watermarked album see placeholders until it has run.
			name: 'watermark-copies',
			schedule: { everyMinutes: 1 },
			maxMinutes: 10,
			run: (timeLeft) => tasks.makeWatermarkedCopies(timeLeft)
		},
		{
			// Every minute, so a new album's zips can resume soon after its upload.
			name: 'checksum-originals',
			schedule: { everyMinutes: 1 },
			maxMinutes: 10,
			run: (timeLeft) => tasks.checksumOriginals(timeLeft)
		},
		{
			// Mornings in the UK (08:00 in winter, 09:00 in summer). An album set to expire
			// within 14 days is warned of the next morning.
			name: 'expiry-warnings',
			schedule: { dailyAtUtcHour: 8 },
			maxMinutes: 10,
			run: (timeLeft) => tasks.warnOfExpiry(timeLeft)
		},
		{
			// Hourly: from the 2nd (UK), records last month's bills and sends them to Stripe; a
			// failed send is retried the next hour. With BILLING_ENABLED off nothing is recorded.
			name: 'monthly-invoices',
			schedule: { everyMinutes: 60 },
			maxMinutes: 20,
			run: async () => {
				if (!stripeBilling.enabled) return 'billing off';
				const r = await stripeBilling.billLastMonth();
				return `recorded ${r.recorded}, sent ${r.sent}, failed ${r.failed}`;
			}
		},
		{
			// Hourly, so each UK day is sampled soon after midnight, and a missed run is made up.
			name: 'sample-usage',
			schedule: { everyMinutes: 60 },
			maxMinutes: 10,
			run: () => tasks.sampleUsage()
		},
		{
			name: 'back-up-originals',
			schedule: { dailyAtUtcHour: 2 },
			maxMinutes: 120,
			run: (timeLeft) => tasks.backUpOriginals(timeLeft)
		}
	]
});

export const startJobs = () => scheduler.start();
export const stopJobs = () => scheduler.stop();

/**
 * Deletes queued files now instead of at the next minute (after a photo deletion). Several
 * calls close together share one run; overlapping containers are safe (rows are locked).
 */
let pending: Promise<unknown> | null = null;
export function deleteSoon() {
	pending ??= tasks
		.deleteQueuedFiles()
		.catch((error: unknown) =>
			reportError(error, { source: 'jobs', doing: 'deletion (will retry)' })
		)
		.finally(() => {
			pending = null;
		});
}

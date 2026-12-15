import * as data from '../data/index.ts';
import { storage } from '../storage/index.ts';
import { createScheduler } from './scheduler.ts';
import { makeCopies } from '../watermarks.ts';
import { createTasks } from './tasks.ts';

// The app's background tasks (step 8b), started from hooks.server.ts.

const tasks = createTasks({ data, storage, makeWatermarkCopies: makeCopies });

const scheduler = createScheduler({
	housekeeping: data.housekeeping,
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
			console.error(`[jobs] deletion failed, will retry: ${String(error)}`)
		)
		.finally(() => {
			pending = null;
		});
}

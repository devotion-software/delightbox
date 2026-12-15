import type { ServerInit } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { closeDatabase } from '#lib/server/data/index.ts';
import { startEmailWorker, stopEmailWorker } from '#lib/server/email/index.ts';

// Runs once when the server starts, before the first request. Not during `vite build`,
// which runs the app to analyse it.
export const init: ServerInit = () => {
	if (building) return;
	startEmailWorker();

	// adapter-node emits this after the HTTP server has closed (SIGTERM from Coolify on deploy).
	// It does not wait for listeners, so finish the current email pass, then close the
	// database pool: with nothing left open, Node exits by itself instead of being killed.
	process.once('sveltekit:shutdown', () => {
		void (async () => {
			try {
				await stopEmailWorker();
			} finally {
				await closeDatabase();
			}
		})();
	});
};

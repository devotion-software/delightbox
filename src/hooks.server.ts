import { isAdmin, requireAdmin } from '#lib/server/admin.ts';
import { redirect } from '@sveltejs/kit';
import type { Handle, ServerInit } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { auth } from '#lib/server/auth/index.ts';
import { ORIGIN } from '$app/env/private';
import { accessFor, apiError, crossSiteRefused } from '#lib/server/auth/access.ts';
import { closeDatabase, signup } from '#lib/server/data/index.ts';
import { startEmailWorker, stopEmailWorker } from '#lib/server/email/index.ts';
import { startJobs, stopJobs } from '#lib/server/jobs/index.ts';
import { isAuthPath, svelteKitHandler } from 'better-auth/svelte-kit';

// Runs once when the server starts, before the first request. Not during `vite build`,
// which runs the app to analyse it.
export const init: ServerInit = () => {
	if (building) return;
	startEmailWorker();
	startJobs();

	// adapter-node emits this after the HTTP server has closed (SIGTERM from Coolify on deploy).
	// It does not wait for listeners, so finish the current email pass and background task
	// (a long one stops at its next batch), then close the database pool: with nothing left open, Node exits by itself instead of being killed.
	process.once('sveltekit:shutdown', () => {
		void (async () => {
			try {
				await Promise.all([stopEmailWorker(), stopJobs()]);
			} finally {
				await closeDatabase();
			}
		})();
	});
};

export const handle: Handle = async ({ event, resolve }) => {
	event.locals.user = null;
	event.locals.photographerId = null;
	event.locals.isAdmin = false;
	if (building) return resolve(event);

	if (crossSiteRefused(event.request, ORIGIN)) {
		return apiError(403, 'cross_site_request');
	}

	// Better Auth's own routes (/api/v1/auth/*) check sessions themselves.
	if (isAuthPath(event.url.toString(), auth.options)) {
		return svelteKitHandler({ event, resolve, auth, building });
	}

	// Cookie (web) or Authorization: Bearer (native apps).
	const found = await auth.api.getSession({ headers: event.request.headers });
	if (found) {
		event.locals.user = { id: found.user.id, email: found.user.email };
		event.locals.isAdmin = isAdmin(found.user.email);
		event.locals.photographerId = await signup.photographerForUser(found.user.id, found.user.email);
	}

	const access = accessFor(event.url.pathname);
	if (access === 'api') {
		if (!event.locals.user) return apiError(401, 'unauthorised');
		if (!event.locals.photographerId) return apiError(403, 'no_account');
	}
	if (access === 'admin') requireAdmin(event);
	if (access === 'page' && !event.locals.photographerId) {
		const next = event.url.pathname + event.url.search;
		redirect(303, `/signin?next=${encodeURIComponent(next)}`);
	}
	return resolve(event);
};

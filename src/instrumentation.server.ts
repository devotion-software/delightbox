/**
 * Starts Sentry on the server. SvelteKit runs this before any app code so the SDK can hook into
 * Node's http module and SvelteKit's own tracing. Off unless SENTRY_DSN is set, and never in
 * tests. What it may collect, and the scrubbing of secret links, is in src/lib/sentry.ts.
 */
import * as Sentry from '@sentry/sveltekit';
import { sharedOptions, tracesSampleRate } from '#lib/sentry.ts';

const dsn = process.env.SENTRY_DSN?.trim();
if (dsn && !process.env.VITEST) {
	Sentry.init({
		dsn,
		environment:
			process.env.SENTRY_ENVIRONMENT ??
			(process.env.NODE_ENV === 'production' ? 'production' : 'development'),
		// Coolify sets SOURCE_COMMIT; the build's source maps are uploaded under the same name.
		...(process.env.SOURCE_COMMIT ? { release: process.env.SOURCE_COMMIT } : {}),
		serverName: 'delightbox',
		tracesSampleRate: tracesSampleRate(process.env.SENTRY_TRACES_SAMPLE_RATE),
		// Browser events come in through our own origin (see hooks.client.ts), so ad-blockers
		// don't drop them and no third-party address is needed in the page.
		integrations: [Sentry.serveTunnelIntegration()],
		...sharedOptions()
	});
}

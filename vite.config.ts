import { sentrySvelteKit } from '@sentry/sveltekit/vite';
import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';

export default defineConfig({
	plugins: [
		// Must come before sveltekit(). Uploads source maps only when the build has
		// SENTRY_AUTH_TOKEN (plus SENTRY_ORG and SENTRY_PROJECT), so stack traces in Sentry point at
		// our source; the maps are then deleted from the build. See docs/DEPLOY.md.
		sentrySvelteKit({
			autoUploadSourceMaps: !!process.env.SENTRY_AUTH_TOKEN,
			org: process.env.SENTRY_ORG,
			project: process.env.SENTRY_PROJECT,
			authToken: process.env.SENTRY_AUTH_TOKEN,
			telemetry: false,
			...(process.env.SOURCE_COMMIT ? { release: { name: process.env.SOURCE_COMMIT } } : {})
		}),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter(),
			// OpenTelemetry spans for handle, loads and actions, which Sentry picks up as traces.
			tracing: { server: true },
			// SvelteKit's own check refuses every body-less POST/DELETE without a matching Origin,
			// which native apps (bearer tokens, no Origin) cannot send. hooks.server.ts does the
			// check instead, for requests that carry cookies (see crossSiteRefused in access.ts).
			csrf: { trustedOrigins: ['*'] }
		})
	],
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					name: 'client',
					browser: {
						enabled: true,
						provider: playwright(),
						instances: [{ browser: 'chromium', headless: true }]
					},
					include: ['src/**/*.svelte.{test,spec}.{js,ts}'],
					exclude: ['src/lib/server/**']
				}
			},

			{
				extends: './vite.config.ts',
				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}', 'src/**/*.db.test.ts']
				}
			},

			{
				// Needs MariaDB from docker-compose.yml: `npm run db:up`, then `npm run test:db`.
				extends: './vite.config.ts',
				test: {
					name: 'db',
					environment: 'node',
					include: ['src/**/*.db.test.ts', 'scripts/**/*.db.test.ts'],
					env: loadEnv('test', process.cwd(), ''),
					globalSetup: ['src/test/db-global-setup.ts'],
					// Tests share one database, so run files one at a time.
					fileParallelism: false
				}
			}
		]
	}
});

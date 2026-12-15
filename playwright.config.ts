import { defineConfig } from '@playwright/test';
import { E2E } from './e2e/env.ts';

export default defineConfig({
	testDir: 'e2e',
	testMatch: '**/*.e2e.ts',
	globalSetup: './e2e/global-setup.ts',
	// Tests share one server and database; keep them in order so rate limits and emails are
	// easy to reason about.
	workers: 1,
	use: { baseURL: E2E.origin },
	webServer: {
		command: 'npm run build && npm run preview',
		port: 4173,
		env: {
			DATABASE_URL: E2E.databaseUrl,
			ORIGIN: E2E.origin,
			MAILPIT_URL: E2E.mailpitUrl,
			RESEND_API_KEY: ''
		}
	}
});

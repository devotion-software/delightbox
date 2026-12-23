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
		// E2E_BUILT=1 uses the build already there. Vite allows one preview server per project, so
		// parts (--shard) run one after another here; on GitHub each has its own machine.
		command: `${process.env.E2E_BUILT ? '' : 'npm run build && '}npm run preview -- --strictPort --port ${E2E.port}`,
		port: E2E.port,
		// Building takes longer than the 60-second default on a busy machine.
		timeout: 600_000,
		env: {
			DATABASE_URL: E2E.databaseUrl,
			ORIGIN: E2E.origin,
			MAILPIT_URL: E2E.mailpitUrl,
			RESEND_API_KEY: '',
			// No email quota in browser tests: runs on the same day would otherwise add up and
			// starve the last tests' sign-in codes. Quotas are covered by unit and database tests.
			EMAIL_DAILY_LIMIT: '0',
			EMAIL_MONTHLY_LIMIT: '0',
			// The platform admin's sign-in (step 24): e2e/admin.e2e.ts makes this account.
			ADMIN_EMAILS: E2E.adminEmail,
			MONITOR_TOKEN: E2E.monitorToken,
			SOURCE_COMMIT: E2E.commit,
			// Selling through Stripe stays off: no test reaches Stripe (database tests use a fake).
			CONNECT_ENABLED: '0',
			S3_ENDPOINT: E2E.storage.endpoint,
			S3_REGION: E2E.storage.region,
			S3_ACCESS_KEY_ID: E2E.storage.accessKeyId,
			S3_SECRET_ACCESS_KEY: E2E.storage.secretAccessKey,
			S3_BUCKET_PHOTOS: E2E.storage.bucket,
			S3_BUCKET_BACKUP: E2E.storage.backupBucket
		}
	}
});

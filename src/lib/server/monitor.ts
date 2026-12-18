import { MONITOR_TOKEN, SOURCE_COMMIT } from '$app/env/private';
import { createMonitor } from '@devotion/monitor';
import pkg from '../../../package.json' with { type: 'json' };
import { pingDatabase } from './data/index.ts';

// The status endpoint (/api/v1/health), read by Coolify's health check and by the admin
// monitor at devotion.software. Anyone gets { ok, status }; with MONITOR_TOKEN, also the
// version, commit and each check. 503 when the database is unreachable, so a deploy that
// cannot reach it never replaces a working one.
export const monitor = createMonitor({
	app: 'delightbox',
	version: pkg.version,
	commit: SOURCE_COMMIT,
	token: MONITOR_TOKEN,
	checks: { database: () => pingDatabase() }
});

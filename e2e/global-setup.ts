import { resetDatabase } from '../src/test/reset-database.ts';
import { E2E } from './env.ts';

// Before the browser tests: a fresh, migrated gallery_e2e. Never the dev database.
export default async function setup() {
	await resetDatabase(E2E.databaseUrl, '_e2e', E2E.adminUrl);
}

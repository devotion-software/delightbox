import { loadEnv } from 'vite';
import { resetDatabase } from './reset-database.ts';

// Runs once before `npm run test:db`.
export default async function setup() {
	const url = loadEnv('test', process.cwd(), '').TEST_DATABASE_URL;
	if (!url) throw new Error('TEST_DATABASE_URL is not set (copy .env.example to .env)');
	await resetDatabase(url, '_test');
}

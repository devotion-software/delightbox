// Applies committed migrations from drizzle/. Plain JavaScript with production
// dependencies only, so it runs in the deployed container before the app starts:
//   node scripts/migrate.js
// Locally, `npm run db:migrate:deploy` loads .env first.
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/mysql2';
import { migrate } from 'drizzle-orm/mysql2/migrator';
import mysql from 'mysql2/promise';

const migrationsFolder = fileURLToPath(new URL('../drizzle', import.meta.url));

/** @param {string} url */
export async function runMigrations(url) {
	// One connection, not a pool: Drizzle's docs advise this for DDL migrations.
	const connection = await mysql.createConnection({ uri: url, timezone: 'Z' });
	try {
		await migrate(drizzle({ client: connection }), { migrationsFolder });
	} finally {
		await connection.end();
	}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error('DATABASE_URL is not set');
		process.exit(1);
	}
	await runMigrations(url);
	console.log('Migrations applied');
}

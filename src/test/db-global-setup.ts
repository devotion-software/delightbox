import mysql from 'mysql2/promise';
import { loadEnv } from 'vite';
import { runMigrations } from '../../scripts/migrate.js';

// Runs once before `npm run test:db`: empties the test database, then applies every
// committed migration, so tests always run against the schema that will be deployed.
export default async function setup() {
	const url = loadEnv('test', process.cwd(), '').TEST_DATABASE_URL;
	if (!url) throw new Error('TEST_DATABASE_URL is not set (copy .env.example to .env)');
	const name = new URL(url).pathname.slice(1);
	if (!name.endsWith('_test')) {
		throw new Error(`Refusing to wipe "${name}": the test database name must end in _test`);
	}

	const connection = await mysql.createConnection({ uri: url, multipleStatements: true });
	try {
		const [tables] = await connection.query<mysql.RowDataPacket[]>(
			'SELECT table_name AS name FROM information_schema.tables WHERE table_schema = ?',
			[name]
		);
		if (tables.length > 0) {
			const list = tables.map((t) => connection.escapeId(String(t.name))).join(', ');
			await connection.query(
				`SET FOREIGN_KEY_CHECKS = 0; DROP TABLE ${list}; SET FOREIGN_KEY_CHECKS = 1;`
			);
		}
	} finally {
		await connection.end();
	}
	await runMigrations(url);
}

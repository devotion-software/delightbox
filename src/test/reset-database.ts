import mysql from 'mysql2/promise';
import { runMigrations } from '../../scripts/migrate.js';

/**
 * Empties a throwaway database and applies every committed migration, so tests run against
 * the schema that will be deployed. Refuses any database whose name lacks the suffix.
 * With adminUrl, creates the database first if it does not exist.
 */
export async function resetDatabase(url: string, suffix: '_test' | '_e2e', adminUrl?: string) {
	const name = new URL(url).pathname.slice(1);
	if (!name.endsWith(suffix)) {
		throw new Error(`Refusing to wipe "${name}": the name must end in ${suffix}`);
	}

	if (adminUrl) {
		const admin = await mysql.createConnection({ uri: adminUrl });
		try {
			const user = decodeURIComponent(new URL(url).username);
			await admin.query(`CREATE DATABASE IF NOT EXISTS ${admin.escapeId(name)}`);
			await admin.query(`GRANT ALL PRIVILEGES ON ${admin.escapeId(name)}.* TO ?@'%'`, [user]);
		} finally {
			await admin.end();
		}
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

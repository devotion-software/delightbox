import { afterAll, describe, expect, it } from 'vitest';
import { createDb, ping } from './db.ts';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is not set (copy .env.example to .env)');

describe('database client', () => {
	const { db, pool } = createDb(url);
	afterAll(() => pool.end());

	it('connects to MariaDB', async () => {
		await expect(ping(db)).resolves.toBeUndefined();
	});

	it('is MariaDB, not MySQL', async () => {
		const [rows] = await pool.query<import('mysql2').RowDataPacket[]>(
			'SELECT VERSION() AS version'
		);
		expect(String(rows[0].version)).toMatch(/MariaDB/);
	});
});

// Creates a sign-up invite code and prints it once (only its hash is stored).
// Plain JavaScript with production dependencies only, so it also runs in the deployed
// container (Coolify → the app → Terminal):
//   node scripts/invite.js --uses 1 --days 30 --note "Sam Taylor"
// Locally: npm run invite -- --uses 1 --days 30 --note "Sam Taylor"
// Must match src/lib/server/ids.ts and data/signup.ts; scripts/invite.db.test.ts checks it.
import { createHash, getRandomValues } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import mysql from 'mysql2/promise';

const ID_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
const INVITE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** @param {number} length @param {string} alphabet */
function randomString(length, alphabet) {
	const cutoff = 256 - (256 % alphabet.length);
	let out = '';
	while (out.length < length) {
		for (const b of getRandomValues(new Uint8Array(length * 2))) {
			if (b < cutoff && out.length < length) out += alphabet[b % alphabet.length];
		}
	}
	return out;
}

/** @param {string} code */
const hashCode = (code) =>
	createHash('sha256')
		.update(code.toUpperCase().replace(/[^0-9A-Z]/g, ''))
		.digest('hex');

/** @param {string} url @param {{ uses: number, days: number, note?: string }} options */
export async function createInvite(url, { uses, days, note }) {
	if (!Number.isInteger(uses) || uses < 1 || uses > 1000) throw new Error('--uses: 1 to 1000');
	if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error('--days: 1 to 365');
	const code = randomString(12, INVITE_ALPHABET).replace(/(.{4})(?=.)/g, '$1-');
	const now = new Date();
	const expiresAt = new Date(now.getTime() + days * 86_400_000);
	const connection = await mysql.createConnection({ uri: url, timezone: 'Z' });
	try {
		await connection.execute(
			'INSERT INTO invite_code (id, code_hash, uses_left, expires_at, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
			[randomString(25, ID_ALPHABET), hashCode(code), uses, expiresAt, note ?? null, now, now]
		);
	} finally {
		await connection.end();
	}
	return { code, expiresAt };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const { values } = parseArgs({
		options: {
			uses: { type: 'string', default: '1' },
			days: { type: 'string', default: '30' },
			note: { type: 'string' }
		}
	});
	const url = process.env.DATABASE_URL;
	if (!url) {
		console.error('DATABASE_URL is not set');
		process.exit(1);
	}
	try {
		const { code, expiresAt } = await createInvite(url, {
			uses: Number(values.uses),
			days: Number(values.days),
			note: values.note
		});
		console.log(`Invite code: ${code}`);
		console.log(`Uses: ${values.uses}. Expires: ${expiresAt.toISOString().slice(0, 10)}.`);
		console.log('Shown once: only its hash is stored.');
	} catch (error) {
		console.error(error instanceof Error ? error.message : error);
		process.exit(1);
	}
}

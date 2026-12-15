import { createHash, randomInt, scrypt, timingSafeEqual } from 'node:crypto';
import { randomString } from './ids.ts';

// Secrets clients type or hold (CLAUDE.md rule 4): album PINs and passwords are stored as
// scrypt hashes; invite links, session tokens and emailed codes as SHA-256 (they are long
// random values, or short-lived codes with few tries, so a slow hash adds nothing).

// OWASP's scrypt settings with 32 MiB of memory per hash (N=2^15, r=8, p=3), so a burst of
// unlock attempts cannot exhaust a small container. The settings are stored with each hash,
// so they can be raised later without breaking existing ones.
const N = 2 ** 15;
const R = 8;
const P = 3;
const KEY_BYTES = 32;

function derive(secret: string, salt: Buffer, n: number, r: number, p: number) {
	return new Promise<Buffer>((resolve, reject) =>
		scrypt(
			secret.normalize('NFC'),
			salt,
			KEY_BYTES,
			{ N: n, r, p, maxmem: 256 * n * r },
			(err, key) => (err ? reject(err) : resolve(key))
		)
	);
}

/** `scrypt$N$r$p$salt$hash`, base64url. */
export async function hashSecret(secret: string): Promise<string> {
	const salt = Buffer.from(crypto.getRandomValues(new Uint8Array(16)));
	const key = await derive(secret, salt, N, R, P);
	return ['scrypt', N, R, P, salt.toString('base64url'), key.toString('base64url')].join('$');
}

export async function verifySecret(secret: string, stored: string | null): Promise<boolean> {
	const parts = stored?.split('$') ?? [];
	if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
	const [n, r, p] = parts.slice(1, 4).map(Number);
	const expected = Buffer.from(parts[5], 'base64url');
	const key = await derive(secret, Buffer.from(parts[4], 'base64url'), n, r, p);
	return key.length === expected.length && timingSafeEqual(key, expected);
}

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

/** Equal SHA-256 hex strings, compared in constant time. */
export const sameHash = (a: string, b: string) =>
	a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Six digits, leading zeros allowed: album PINs and emailed codes. */
export const sixDigits = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

/** Typed PINs and codes: spaces and dashes do not matter. */
export const digitsOnly = (value: string) => value.replace(/[\s-]/g, '');

/** Private invite links and client session tokens: about 165 bits. */
export const INVITE_TOKEN_LENGTH = 32;
export const newToken = () => randomString(INVITE_TOKEN_LENGTH);

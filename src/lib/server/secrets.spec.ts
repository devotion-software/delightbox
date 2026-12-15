import { describe, expect, it } from 'vitest';
import {
	digitsOnly,
	hashSecret,
	newToken,
	sameHash,
	sha256,
	sixDigits,
	verifySecret
} from './secrets.ts';

describe('secrets', () => {
	it('hashes with a fresh salt and checks only the right secret', async () => {
		const [a, b] = [await hashSecret('482913'), await hashSecret('482913')];
		expect(a).toMatch(/^scrypt\$32768\$8\$3\$[\w-]+\$[\w-]+$/);
		expect(a).not.toBe(b);
		expect(a).not.toContain('482913');
		expect(await verifySecret('482913', a)).toBe(true);
		expect(await verifySecret('482914', a)).toBe(false);
		expect(await verifySecret('', a)).toBe(false);
	});

	it('refuses missing or malformed hashes', async () => {
		expect(await verifySecret('x', null)).toBe(false);
		expect(await verifySecret('x', 'plain-text')).toBe(false);
		expect(await verifySecret('x', sha256('x'))).toBe(false);
	});

	it('treats composed and decomposed accents as the same password', async () => {
		const stored = await hashSecret('café-garden');
		expect(await verifySecret('café-garden', stored)).toBe(true);
	});

	it('makes six-digit codes and long tokens', () => {
		for (let i = 0; i < 200; i++) expect(sixDigits()).toMatch(/^\d{6}$/);
		expect(newToken()).toMatch(/^[0-9a-z]{32}$/);
		expect(digitsOnly('123 456')).toBe('123456');
		expect(digitsOnly('123-456')).toBe('123456');
		expect(sameHash(sha256('a'), sha256('a'))).toBe(true);
		expect(sameHash(sha256('a'), sha256('b'))).toBe(false);
	});
});

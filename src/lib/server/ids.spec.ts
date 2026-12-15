import { describe, expect, it } from 'vitest';
import { newId, newUrlKey, randomString } from './ids.ts';

describe('ids', () => {
	it('makes 25-character lowercase IDs', () => {
		for (let i = 0; i < 200; i++) expect(newId()).toMatch(/^[0-9a-z]{25}$/);
	});

	it('makes 8-character URL keys', () => {
		expect(newUrlKey()).toMatch(/^[0-9a-z]{8}$/);
	});

	it('does not repeat', () => {
		const ids = new Set(Array.from({ length: 10_000 }, newId));
		expect(ids.size).toBe(10_000);
	});

	it('uses every character roughly evenly', () => {
		const counts = new Map<string, number>();
		for (const c of randomString(36_000)) counts.set(c, (counts.get(c) ?? 0) + 1);
		expect(counts.size).toBe(36);
		// Expected 1000 each; a biased generator would skew the first few characters.
		for (const n of counts.values()) expect(n).toBeGreaterThan(800);
	});
});

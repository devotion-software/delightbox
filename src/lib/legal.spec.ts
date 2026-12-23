import { describe, expect, it } from 'vitest';
import { isPublished, LEGAL } from './legal.ts';

describe('legal pages', () => {
	it('stay drafts until every detail is filled in', () => {
		const full = Object.fromEntries(Object.keys(LEGAL).map((k) => [k, 'x'])) as typeof LEGAL;
		expect(isPublished(full)).toBe(true);
		for (const key of Object.keys(LEGAL)) {
			expect(isPublished({ ...full, [key]: null })).toBe(false);
			expect(isPublished({ ...full, [key]: ' ' })).toBe(false);
		}
	});
});

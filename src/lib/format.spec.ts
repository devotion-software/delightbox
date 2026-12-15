import { describe, expect, it } from 'vitest';
import { albumMeta, daysLeft, formatBytes, formatDate, plural } from './format.ts';

describe('format', () => {
	it.each([
		[0, '0 GB'],
		[400, '1 KB'],
		[25_000_000, '25 MB'],
		[1_000_000_000, '1 GB'],
		[14_200_000_000, '14.2 GB'],
		[38_049_999_999, '38 GB']
	])('formatBytes(%d) = %s', (bytes, text) => {
		expect(formatBytes(bytes)).toBe(text);
	});

	it('writes album lines like the mockup', () => {
		expect(albumMeta({ photoCount: 612, totalBytes: 14_200_000_000, status: 'published' })).toBe(
			'612 photos · 14.2 GB · Shared'
		);
		expect(albumMeta({ photoCount: 1, totalBytes: 20_000_000, status: 'draft' })).toBe(
			'1 photo · 20 MB · Draft'
		);
		expect(albumMeta({ photoCount: 0, totalBytes: 0, status: 'draft' })).toBe(
			'No photos yet · Draft'
		);
		expect(plural(1200, 'photo')).toBe('1,200 photos');
	});

	it('dates and days left', () => {
		expect(formatDate('2026-12-15')).toBe('15 Dec 2026');
		const now = new Date('2026-12-15T12:00:00Z');
		expect(daysLeft('2027-01-14T12:00:00Z', now)).toBe(30);
		expect(daysLeft('2026-12-15T13:00:00Z', now)).toBe(1);
		expect(daysLeft('2026-12-01T00:00:00Z', now)).toBe(0);
	});
});

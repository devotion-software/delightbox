import { describe, expect, it } from 'vitest';
import { MAX_ORIGINAL_BYTES, MAX_PARTS, PART_BYTES, partBytesFor, photoKeys } from './uploads.ts';

describe('uploads of any size', () => {
	it('keeps 8 MiB parts until a file needs more than 10,000 of them', () => {
		expect(partBytesFor(17 * 1024 * 1024)).toBe(PART_BYTES);
		expect(partBytesFor(PART_BYTES * MAX_PARTS)).toBe(PART_BYTES);
		expect(partBytesFor(PART_BYTES * MAX_PARTS + 1)).toBe(PART_BYTES + 1024 * 1024);
	});

	it('fits the largest file allowed in 10,000 parts of at most 5 GiB', () => {
		const part = partBytesFor(MAX_ORIGINAL_BYTES);
		expect(Math.ceil(MAX_ORIGINAL_BYTES / part)).toBeLessThanOrEqual(MAX_PARTS);
		expect(part).toBeLessThanOrEqual(5 * 1024 ** 3);
		expect(part % (1024 * 1024)).toBe(0);
	});

	it('keeps a plain extension in the original’s storage key, and nothing else', () => {
		const key = (name: string) => photoKeys('p', 'a', 'x', name).originalKey;
		expect(key('IMG_1.JPG')).toBe('p/a/x/original.jpg');
		expect(key('DSC_0042.NEF')).toBe('p/a/x/original.nef');
		expect(key('notes')).toBe('p/a/x/original');
		expect(key('evil.j/pg')).toBe('p/a/x/original');
		expect(key('a.verylongextension')).toBe('p/a/x/original');
	});
});

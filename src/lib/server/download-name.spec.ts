import { describe, expect, it } from 'vitest';
import { attachment, safeFilename } from './download-name.ts';

describe('download names', () => {
	it('keeps an ordinary name as it is', () => {
		expect(attachment('IMG_2041.jpg')).toBe(
			`attachment; filename="IMG_2041.jpg"; filename*=UTF-8''IMG_2041.jpg`
		);
	});

	it('gives old clients an ASCII name and the rest the exact one', () => {
		expect(attachment('Zoë & Ben (1).jpg')).toBe(
			`attachment; filename="Zoe & Ben (1).jpg"; filename*=UTF-8''Zo%C3%AB%20%26%20Ben%20%281%29.jpg`
		);
		expect(attachment('写真.jpg')).toBe(
			`attachment; filename="photo.jpg"; filename*=UTF-8''%E5%86%99%E7%9C%9F.jpg`
		);
	});

	it('cannot break out of the header or name a path', () => {
		const header = attachment('a"; filename="evil.exe\r\nX-Bad: 1\\..\\../x.jpg');
		expect(header).not.toMatch(/[\r\n]/);
		expect(header.match(/"/g)).toHaveLength(2);
		expect(safeFilename('../../etc/passwd')).toBe('_.._etc_passwd');
		expect(safeFilename('...')).toBe('photo.jpg');
		expect(safeFilename(' ')).toBe('photo.jpg');
		expect(attachment('100%.jpg')).toContain('filename="100_.jpg"');
	});
});

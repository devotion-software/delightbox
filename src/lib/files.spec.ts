import { describe, expect, it } from 'vitest';
import { canPrint, fileTypeLabel } from './files.ts';

describe('files of any type', () => {
	it('names a file type from its extension', () => {
		expect(fileTypeLabel('DSC_0042.NEF')).toBe('NEF');
		expect(fileTypeLabel('first dance.mp4')).toBe('MP4');
		expect(fileTypeLabel('notes')).toBe('File');
		expect(fileTypeLabel('archive.tar.gz')).toBe('GZ');
		expect(fileTypeLabel('weird.<script>')).toBe('File');
	});

	it('offers prints only of JPEGs with a preview', () => {
		expect(canPrint({ mimeType: 'image/jpeg', hasPreview: true })).toBe(true);
		expect(canPrint({ mimeType: 'image/heic', hasPreview: true })).toBe(false);
		expect(canPrint({ mimeType: 'image/jpeg', hasPreview: false })).toBe(false);
	});
});

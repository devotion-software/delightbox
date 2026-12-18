import { describe, expect, it } from 'vitest';
import { canPrint, fileTypeLabel, needsPrintJpeg } from './files.ts';

describe('files of any type', () => {
	it('names a file type from its extension', () => {
		expect(fileTypeLabel('DSC_0042.NEF')).toBe('NEF');
		expect(fileTypeLabel('first dance.mp4')).toBe('MP4');
		expect(fileTypeLabel('notes')).toBe('File');
		expect(fileTypeLabel('archive.tar.gz')).toBe('GZ');
		expect(fileTypeLabel('weird.<script>')).toBe('File');
	});

	it('offers prints when allowed, with a preview and a JPEG to print from', () => {
		const file = { mimeType: 'image/jpeg', hasPreview: true, printable: true, printKey: null };
		expect(canPrint(file)).toBe(true);
		expect(needsPrintJpeg(file)).toBe(false);
		expect(canPrint({ ...file, printable: false })).toBe(false);
		expect(canPrint({ ...file, hasPreview: false })).toBe(false);
		const heic = { ...file, mimeType: 'image/heic' };
		expect(canPrint(heic)).toBe(false);
		expect(needsPrintJpeg(heic)).toBe(true);
		expect(canPrint({ ...heic, printKey: 'a/b/c/print-x.jpg' })).toBe(true);
		expect(needsPrintJpeg({ ...heic, printKey: 'a/b/c/print-x.jpg' })).toBe(false);
		expect(needsPrintJpeg({ ...heic, printable: false })).toBe(false);
	});
});

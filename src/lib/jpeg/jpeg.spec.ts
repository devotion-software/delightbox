import { describe, expect, it } from 'vitest';
import { displaySize, NotJpegError, readJpeg, TruncatedJpegError } from './read.ts';
import { applyToBytes } from '../metadata/edits.ts';
import { analyseMetadata } from '../metadata/index.ts';
import { bytesSource } from '../metadata/source.ts';
import { contains, GPS_MARK, testJpeg } from './test-jpeg.ts';

describe('readJpeg', () => {
	it.each([true, false])('reads size, orientation, date and GPS (little-endian %s)', (little) => {
		const info = readJpeg(testJpeg({ little, orientation: 6 }));
		expect(info).toMatchObject({
			width: 6000,
			height: 4000,
			orientation: 6,
			takenAt: '2026-06-14T13:05:00',
			exifGps: true,
			xmpGps: false
		});
		expect(displaySize(info)).toEqual({ width: 4000, height: 6000 });
	});

	it('finds GPS in XMP, and none in plain XMP or no EXIF', () => {
		expect(readJpeg(testJpeg({ exifGps: false, xmp: 'gps' })).xmpGps).toBe(true);
		const plain = readJpeg(testJpeg({ exifGps: false, xmp: 'plain' }));
		expect(plain).toMatchObject({ exifGps: false, xmpGps: false });
		expect(readJpeg(testJpeg({ exif: false }))).toMatchObject({
			orientation: 1,
			takenAt: null,
			exifGps: false
		});
	});

	it('refuses other files and asks for more bytes when the header is cut short', () => {
		expect(() => readJpeg(new TextEncoder().encode('<html>'))).toThrow(NotJpegError);
		expect(() => readJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]))).toThrow(
			NotJpegError
		);
		const full = testJpeg();
		expect(() => readJpeg(full.subarray(0, 120))).toThrow(TruncatedJpegError);
	});
});

/** Location removed by the metadata code (src/lib/metadata), as uploads do. */
async function removeLocation(original: Uint8Array) {
	const r = await analyseMetadata(bytesSource(original), 'a.jpg', ['location']);
	return { bytes: applyToBytes(original, r.edits), removed: r.removed.includes('location') };
}

describe('removing location', () => {
	it.each([
		['EXIF GPS, little-endian', { little: true }],
		['EXIF GPS, big-endian', { little: false }],
		['EXIF GPS in both IFDs', { gpsInThumbnailIfd: true }],
		['XMP GPS only', { exifGps: false, xmp: 'gps' as const }],
		['EXIF and XMP GPS', { xmp: 'gps' as const }],
		['extended XMP', { exifGps: false, extendedXmp: true }]
	])('%s: removes it and keeps the rest', async (_, options) => {
		const original = testJpeg(options);
		const { bytes, removed } = await removeLocation(original);
		expect(removed).toBe(true);

		const info = readJpeg(bytes);
		expect(info).toMatchObject({ exifGps: false, xmpGps: false, width: 6000, height: 4000 });
		expect(info.takenAt).toBe('2026-06-14T13:05:00');
		expect(contains(bytes, GPS_MARK)).toBe(false);
		expect(contains(bytes, 'GPSL')).toBe(false);
		// Copyright stays; the image data after the header is untouched.
		expect(contains(bytes, 'ABC')).toBe(true);
		expect([...bytes.subarray(-5)]).toEqual([0x12, 0x34, 0x56, 0xff, 0xd9]);
		// The input is not changed.
		expect(contains(original, GPS_MARK) || contains(original, 'GPSL')).toBe(true);
	});

	it('leaves a file without location data byte-for-byte the same', async () => {
		const original = testJpeg({ exifGps: false, xmp: 'plain' });
		const { bytes, removed } = await removeLocation(original);
		expect(removed).toBe(false);
		expect(bytes).toEqual(original);
	});

	it('keeps orientation and the other EXIF entries readable', async () => {
		const { bytes } = await removeLocation(testJpeg({ orientation: 8, little: false }));
		expect(readJpeg(bytes)).toMatchObject({ orientation: 8, takenAt: '2026-06-14T13:05:00' });
	});
});

import { describe, expect, it } from 'vitest';
import { requestedRange } from './http-range.ts';
import { zipChoice, zipEntries, zipFilename, type ZipPhoto } from './zip-entries.ts';
import { createZipSlots } from './zip-slots.ts';

const FOLDER_A = 'a'.repeat(25);
const FOLDER_B = 'b'.repeat(25);
const created = new Date('2026-06-14T12:00:00Z');
const taken = new Date('2026-06-14T15:42:18Z');

const photo = (filename: string, folderId: string | null, extra: Partial<ZipPhoto> = {}) =>
	({
		id: filename,
		folderId,
		filename,
		originalKey: `key/${filename}`,
		originalBytes: 100,
		crc32: 1,
		takenAt: null,
		createdAt: created,
		...extra
	}) satisfies ZipPhoto;

describe('zip choices', () => {
	const q = (s: string) => zipChoice(new URLSearchParams(s));
	it('reads the whole album, a folder or favourites from the address', () => {
		expect(q('')).toEqual({ kind: 'album' });
		expect(q(`folder=${FOLDER_A}`)).toEqual({ kind: 'folder', folderId: FOLDER_A });
		expect(q('favourites')).toEqual({ kind: 'favourites' });
		expect(q('favourites=1')).toEqual({ kind: 'favourites' });
		expect(q('folder=nope')).toBeNull();
		expect(q(`folder=${FOLDER_A}&favourites`)).toBeNull();
	});

	it('names the zip after the album', () => {
		expect(zipFilename('rosa-and-theo', { kind: 'album' })).toBe('rosa-and-theo.zip');
		expect(
			zipFilename('rosa-and-theo', { kind: 'folder', folderId: FOLDER_A }, 'Getting Ready & Vows')
		).toBe('rosa-and-theo-getting-ready-and-vows.zip');
		expect(zipFilename('rosa-and-theo', { kind: 'folder', folderId: FOLDER_A }, '写真')).toBe(
			'rosa-and-theo-folder.zip'
		);
		expect(zipFilename('rosa-and-theo', { kind: 'favourites' })).toBe(
			'rosa-and-theo-favourites.zip'
		);
	});
});

describe('zip entries', () => {
	it('puts album folders in folders, and loose photos at the top', () => {
		const entries = zipEntries(
			[
				photo('loose.jpg', null, { takenAt: taken }),
				photo('a.jpg', FOLDER_A),
				photo('b.jpg', FOLDER_B)
			],
			[
				{ id: FOLDER_A, name: 'Ceremony' },
				{ id: FOLDER_B, name: 'Party: late/night.' }
			]
		);
		expect(entries.map((e) => e.name)).toEqual([
			'loose.jpg',
			'Ceremony/a.jpg',
			'Party_ late_night/b.jpg'
		]);
		expect(entries[0]).toMatchObject({
			size: 100,
			crc32: 1,
			modified: taken,
			key: 'key/loose.jpg'
		});
		expect(entries[1].modified).toEqual(created);
	});

	it('renames duplicates, ignoring case, within each folder', () => {
		const entries = zipEntries(
			[
				photo('IMG_1.jpg', null),
				photo('img_1.JPG', null),
				photo('IMG_1.jpg', null),
				photo('IMG_1.jpg', FOLDER_A),
				photo('Ceremony', null),
				photo('noext', FOLDER_A),
				photo('noext', FOLDER_A)
			],
			[
				{ id: FOLDER_A, name: 'Ceremony' },
				{ id: FOLDER_B, name: 'ceremony' }
			]
		);
		expect(entries.map((e) => e.name)).toEqual([
			'IMG_1.jpg',
			'img_1 (2).JPG',
			'IMG_1 (3).jpg',
			'Ceremony/IMG_1.jpg',
			// A photo cannot take a folder's name.
			'Ceremony (3)',
			'Ceremony/noext',
			'Ceremony/noext (2)'
		]);
	});

	it('flattens folders and favourites, and never names a path outside the zip', () => {
		const entries = zipEntries(
			[photo('../../evil.jpg', FOLDER_A), photo('a.jpg', FOLDER_B), photo('a.jpg', FOLDER_A)],
			null
		);
		expect(entries.map((e) => e.name)).toEqual(['_.._evil.jpg', 'a.jpg', 'a (2).jpg']);
		expect(zipEntries([photo('x.jpg', FOLDER_A)], [{ id: FOLDER_A, name: '  ' }])[0].name).toBe(
			'Folder/x.jpg'
		);
	});
});

describe('byte ranges', () => {
	const ETAG = '"abc"';
	const range = (value: string | null, ifRange: string | null = null, size = 1000) =>
		requestedRange(
			new Headers({
				...(value ? { range: value } : {}),
				...(ifRange ? { 'if-range': ifRange } : {})
			}),
			size,
			ETAG
		);

	it('reads one range in each form', () => {
		expect(range(null)).toBeNull();
		expect(range('bytes=0-99')).toEqual({ first: 0, last: 99 });
		expect(range('bytes=500-')).toEqual({ first: 500, last: 999 });
		expect(range('bytes=-100')).toEqual({ first: 900, last: 999 });
		expect(range('bytes=-5000')).toEqual({ first: 0, last: 999 });
		expect(range('bytes=990-5000')).toEqual({ first: 990, last: 999 });
	});

	it('sends the whole file for several ranges, other units, nonsense or another version', () => {
		expect(range('bytes=0-1,5-6')).toBeNull();
		expect(range('items=0-1')).toBeNull();
		expect(range('bytes=9-1')).toBeNull();
		expect(range('bytes=-')).toBeNull();
		expect(range('bytes=0-99', '"old"')).toBeNull();
		expect(range('bytes=0-99', 'Wed, 21 Oct 2026 07:28:00 GMT')).toBeNull();
		expect(range('bytes=0-99', ETAG)).toEqual({ first: 0, last: 99 });
	});

	it('refuses a range wholly past the end', () => {
		expect(range('bytes=1000-')).toBe('unsatisfiable');
		expect(range('bytes=-0')).toBe('unsatisfiable');
	});
});

describe('zip slots', () => {
	it('allows two per IP and six in all, and frees each once', () => {
		const slots = createZipSlots(2, 6);
		const a1 = slots.take('a')!;
		const a2 = slots.take('a')!;
		expect(slots.take('a')).toBeNull();
		a1();
		a1(); // a second call frees nothing more
		expect(slots.inUse).toBe(1);
		const a3 = slots.take('a');
		expect(a3).not.toBeNull();
		expect(slots.take('a')).toBeNull();
		const others = ['b', 'b', 'c', 'c'].map((ip) => slots.take(ip));
		expect(others.every(Boolean)).toBe(true);
		expect(slots.take('d')).toBeNull();
		a2();
		expect(slots.take('d')).not.toBeNull();
	});
});

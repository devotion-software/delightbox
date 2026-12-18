import { describe, expect, it } from 'vitest';
import { importKey, isSystemFile, planImport, tidyTitle, type SourceFile } from './plan.ts';

const file = (path: string, size = 100, readable = true): SourceFile => ({
	path,
	size,
	lastModified: 0,
	readable,
	open: () => Promise.resolve(new Blob([new Uint8Array(size)]))
});
const zip = (name: string, paths: string[]) => ({
	name,
	kind: 'zip' as const,
	files: paths.map((p) => file(p))
});
const shape = (a: ReturnType<typeof planImport>['albums'][number]) => ({
	title: a.title,
	loose: a.loose.map((f) => f.name),
	folders: a.folders.map((f) => [f.name, f.files.map((x) => x.name)])
});

describe('planning an import', () => {
	it('one zip, one album: a wrapping folder is skipped, the next level becomes folders', () => {
		const { albums } = planImport([
			zip('Smith_Wedding_2025.zip', [
				'Smith Wedding/Ceremony/IMG_10.jpg',
				'Smith Wedding/Ceremony/IMG_2.jpg',
				'Smith Wedding/Getting ready/IMG_1.jpg',
				'Smith Wedding/Getting ready/Details/IMG_5.jpg',
				'Smith Wedding/cover.jpg'
			])
		]);
		expect(albums.map(shape)).toEqual([
			{
				title: 'Smith Wedding 2025',
				loose: ['cover.jpg'],
				folders: [
					['Ceremony', ['IMG_2.jpg', 'IMG_10.jpg']],
					// Deeper folders join their top folder.
					['Getting ready', ['IMG_1.jpg', 'IMG_5.jpg']]
				]
			}
		]);
		expect(albums[0]).toMatchObject({ count: 5, bytes: 500 });
	});

	it('a gallery split across zips is joined back into one album', () => {
		const { albums } = planImport([
			zip('Jones Family (2 of 2).zip', ['Jones Family/Beach/b.jpg']),
			zip('Jones Family (1 of 2).zip', ['Jones Family/Beach/a.jpg', 'Jones Family/Park/c.jpg']),
			zip('Garden-Party-Part-1.zip', ['1.jpg']),
			zip('Garden-Party-Part-2.zip', ['2.jpg']),
			zip('Other.zip', ['x.jpg'])
		]);
		expect(albums.map(shape)).toEqual([
			{ title: 'Garden Party', loose: ['1.jpg', '2.jpg'], folders: [] },
			{
				title: 'Jones Family',
				loose: [],
				folders: [
					['Beach', ['a.jpg', 'b.jpg']],
					['Park', ['c.jpg']]
				]
			},
			{ title: 'Other', loose: ['x.jpg'], folders: [] }
		]);
		expect(albums[1].sources).toEqual(['Jones Family (1 of 2).zip', 'Jones Family (2 of 2).zip']);
	});

	it('skips system files, empty files and files the browser cannot unpack, and says so', () => {
		const { albums, skipped } = planImport([
			{
				name: 'Mix.zip',
				kind: 'zip',
				files: [
					file('a.jpg'),
					file('__MACOSX/._a.jpg'),
					file('.DS_Store'),
					file('Thumbs.db'),
					file('empty.jpg', 0),
					file('odd.jpg', 100, false)
				]
			},
			zip('Nothing.zip', ['.DS_Store'])
		]);
		expect(albums.map((a) => a.title)).toEqual(['Mix']);
		expect(albums[0].count).toBe(1);
		expect(skipped.map((s) => [s.path, s.reason])).toEqual([
			['__MACOSX/._a.jpg', 'system'],
			['.DS_Store', 'system'],
			['Thumbs.db', 'system'],
			['empty.jpg', 'empty'],
			['odd.jpg', 'unreadable'],
			['.DS_Store', 'system']
		]);
	});

	it('folders the browser unzipped work the same way', () => {
		const { albums } = planImport([
			{ name: 'Rosa portraits', kind: 'folder', files: [file('Studio/1.jpg'), file('2.jpg')] }
		]);
		expect(albums.map(shape)).toEqual([
			{ title: 'Rosa portraits', loose: ['2.jpg'], folders: [['Studio', ['1.jpg']]] }
		]);
	});

	it('the same downloads give the same key, and different ones a different key', () => {
		const a = planImport([zip('A.zip', ['1.jpg', '2.jpg'])]).albums[0].key;
		expect(planImport([zip('A.zip', ['2.jpg', '1.jpg'])]).albums[0].key).toBe(a);
		expect(planImport([zip('A.zip', ['1.jpg'])]).albums[0].key).not.toBe(a);
		expect(a).toMatch(/^imp-[0-9a-z]+$/);
		expect(importKey('zip', ['b', 'a'], 1, 1)).toBe(importKey('zip', ['a', 'b'], 1, 1));
	});
});

describe('tidying names', () => {
	it('makes a readable album title from a file name', () => {
		expect(tidyTitle('Smith_Wedding__2025')).toBe('Smith Wedding 2025');
		expect(tidyTitle('garden-party-june')).toBe('garden party june');
		expect(tidyTitle('Smith-Jones Wedding')).toBe('Smith-Jones Wedding');
		expect(tidyTitle('   ')).toBe('Imported album');
		expect(tidyTitle('x'.repeat(300))).toHaveLength(200);
	});

	it('knows system files', () => {
		expect(isSystemFile('__MACOSX/a/b.jpg')).toBe(true);
		expect(isSystemFile('a/._IMG_1.jpg')).toBe(true);
		expect(isSystemFile('a/desktop.ini')).toBe(true);
		expect(isSystemFile('a/IMG_1.jpg')).toBe(false);
	});
});

import { describe, expect, it } from 'vitest';
import {
	exportFilename,
	favouritesCsv,
	filenameList,
	type FavouriteListView
} from './favourite-lists.ts';

const list = (photos: FavouriteListView['photos'], who = 'Ann Smith'): FavouriteListView => ({
	id: 'l',
	who,
	email: null,
	updatedAt: '2026-12-15T12:00:00.000Z',
	photos
});

describe('favourites export', () => {
	it('writes one row per photo, in the order picked', () => {
		const csv = favouritesCsv(
			list([
				{ id: '1', filename: 'IMG_2.jpg', folder: 'Ceremony' },
				{ id: '2', filename: 'IMG_1.jpg', folder: null }
			])
		);
		expect(csv).toBe('Filename,Folder\r\nIMG_2.jpg,Ceremony\r\nIMG_1.jpg,\r\n');
	});

	it('quotes commas and quotes, and stops spreadsheet formulas', () => {
		const csv = favouritesCsv(
			list([
				{ id: '1', filename: 'a, "b".jpg', folder: '=HYPERLINK("x")' },
				{ id: '2', filename: '+1.jpg', folder: '@SUM' },
				{ id: '3', filename: '-x.jpg', folder: null }
			])
		);
		expect(csv.split('\r\n').slice(1, 4)).toEqual([
			'"a, ""b"".jpg","\'=HYPERLINK(""x"")"',
			"'+1.jpg,'@SUM",
			"'-x.jpg,"
		]);
	});

	it('lists file names for Lightroom', () => {
		expect(
			filenameList(
				list([
					{ id: '1', filename: 'IMG_1.jpg', folder: null },
					{ id: '2', filename: 'IMG_9.jpg', folder: null }
				])
			)
		).toBe('IMG_1.jpg, IMG_9.jpg');
	});

	it('makes a safe download name', () => {
		expect(exportFilename('smith-wedding', list([], 'Zoë "O\'Neil" / 2'))).toBe(
			'smith-wedding-favourites-zoe-o-neil-2.csv'
		);
		expect(exportFilename('smith-wedding', list([], '😀'))).toBe('smith-wedding-favourites.csv');
	});
});

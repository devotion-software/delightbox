import { describe, expect, it } from 'vitest';
import { applyPlace, buildLayout, changesNothing, inOrder, placementFromDrop } from './layout.ts';

const photos = [
	{ id: 'a', folderId: null },
	{ id: 'b', folderId: null },
	{ id: 'c', folderId: 'f1' },
	{ id: 'd', folderId: 'f1' },
	{ id: 'e', folderId: 'f2' }
];
const layout = buildLayout(photos, ['f1', 'f2']);
const ids = (l: typeof layout) => l.map((g) => g.photos.map((p) => p.id).join(''));

describe('arranging in the browser', () => {
	it('builds a group per section, empty folders included', () => {
		expect(ids(buildLayout(photos, ['f1', 'f2', 'f3']))).toEqual(['ab', 'cd', 'e', '']);
	});

	it('places before a photo or at the end, like the server', () => {
		expect(
			ids(applyPlace(layout, { photoIds: ['d'], folderId: 'f1', beforePhotoId: 'c' }))
		).toEqual(['ab', 'dc', 'e']);
		const moved = applyPlace(layout, { photoIds: ['e', 'a'], folderId: 'f1', beforePhotoId: 'd' });
		expect(ids(moved)).toEqual(['b', 'cead', '']);
		expect(inOrder(moved).find((p) => p.id === 'a')?.folderId).toBe('f1');
		expect(
			ids(applyPlace(layout, { photoIds: ['c'], folderId: null, beforePhotoId: null }))
		).toEqual(['abc', 'd', 'e']);
	});

	it('reads a drop: the next photo that is not moving is the anchor', () => {
		const items = [{ id: 'c' }, { id: 'a' }, { id: 'b' }, { id: 'd' }];
		expect(placementFromDrop(items, 'a', 'f1', ['a', 'b'])).toEqual({
			photoIds: ['a', 'b'],
			folderId: 'f1',
			beforePhotoId: 'd'
		});
		expect(
			placementFromDrop([{ id: 'c' }, { id: 'a' }], 'a', 'f1', ['a']).beforePhotoId
		).toBeNull();
	});

	it('knows when a drop changes nothing', () => {
		expect(changesNothing(layout, { photoIds: ['a'], folderId: null, beforePhotoId: 'b' })).toBe(
			true
		);
		expect(changesNothing(layout, { photoIds: ['a'], folderId: null, beforePhotoId: null })).toBe(
			false
		);
	});
});

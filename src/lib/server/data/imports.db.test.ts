import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { InvalidInputError } from './errors.ts';
import { album } from './schema.ts';
import { makeAccount, testDataLayer } from './test-fixtures.ts';

// Imports from other platforms' downloads (owner, 18 Dec 2026). Tenancy: isolation.db.test.ts
// and below.

const env = testDataLayer();
afterAll(() => env.pool.end());

let a: Awaited<ReturnType<typeof makeAccount>>;
let b: Awaited<ReturnType<typeof makeAccount>>;
beforeAll(async () => {
	a = await makeAccount(env, 'Import Studio');
	b = await makeAccount(env, 'Other Import Studio');
});

const keyOf = (name: string) => `imp-${name}`;

describe('imports', () => {
	it('makes a draft album with its folders, in order, from the import key', async () => {
		const r = await a.me.imports.prepare({
			key: keyOf('smith1'),
			title: 'Smith Wedding 2025',
			folders: ['Getting ready', 'Ceremony'],
			startingPoint: 'cinematic',
			metadataRemove: ['camera', 'location']
		});
		expect(r.created).toBe(true);
		expect(r.album).toMatchObject({
			title: 'Smith Wedding 2025',
			status: 'draft',
			importKey: 'imp-smith1',
			metadataRemove: ['location', 'camera'],
			keepLocation: false
		});
		expect(r.folders.map((f) => f.name)).toEqual(['Getting ready', 'Ceremony']);
		const folders = await a.me.folders.list(r.album.id);
		expect(folders.map((f) => [f.id, f.name])).toEqual(r.folders.map((f) => [f.id, f.name]));
	});

	it('the same key again finds the same album, keeps changes, and adds missing folders', async () => {
		const first = await a.me.imports.prepare({
			key: keyOf('jones'),
			title: 'Jones',
			folders: ['Beach']
		});
		await a.me.albums.update(first.album.id, { title: 'The Joneses' });
		const again = await a.me.imports.prepare({
			key: keyOf('jones'),
			title: 'Jones',
			// Matched ignoring case; a new one is added at the end; repeats are one folder.
			folders: ['BEACH', 'Park', 'park'],
			startingPoint: 'studio'
		});
		expect(again.created).toBe(false);
		expect(again.album.id).toBe(first.album.id);
		expect(again.album.title).toBe('The Joneses');
		expect(again.folders.map((f) => f.name)).toEqual(['BEACH', 'Park', 'park']);
		expect(again.folders[0].id).toBe(first.folders[0].id);
		expect(again.folders[2].id).toBe(again.folders[1].id);
		expect((await a.me.folders.list(first.album.id)).map((f) => f.name)).toEqual(['Beach', 'Park']);
	});

	it('two imports of the same downloads at once make one album', async () => {
		const input = { key: keyOf('race'), title: 'Race', folders: ['One', 'Two'] };
		const [x, y] = await Promise.all([a.me.imports.prepare(input), a.me.imports.prepare(input)]);
		expect(x.album.id).toBe(y.album.id);
		expect([x.created, y.created].sort()).toEqual([false, true]);
		expect(await a.me.folders.list(x.album.id)).toHaveLength(2);
	});

	it('an album in Recently deleted is not carried on: a new one is made', async () => {
		const first = await a.me.imports.prepare({ key: keyOf('gone'), title: 'Gone', folders: [] });
		await a.me.albums.delete(first.album.id);
		const again = await a.me.imports.prepare({ key: keyOf('gone'), title: 'Gone', folders: [] });
		expect(again.created).toBe(true);
		expect(again.album.id).not.toBe(first.album.id);
	});

	it("the same key as another photographer's import makes the caller's own album", async () => {
		const mine = await a.me.imports.prepare({ key: keyOf('shared'), title: 'A', folders: ['F'] });
		const theirs = await b.me.imports.prepare({ key: keyOf('shared'), title: 'B', folders: ['F'] });
		expect(theirs.created).toBe(true);
		expect(theirs.album.id).not.toBe(mine.album.id);
		expect(theirs.folders[0].id).not.toBe(mine.folders[0].id);
		const [row] = await env.db.select().from(album).where(eq(album.id, theirs.album.id));
		expect(row.photographerId).toBe(b.id);
	});

	it('checks what it is given', async () => {
		const bad = [
			{ key: 'not-a-key', title: 'X', folders: [] },
			{ key: keyOf('x'), title: '   ', folders: [] },
			{ key: keyOf('x'), title: 'X', folders: [' '] },
			{ key: keyOf('x'), title: 'X', folders: ['x'.repeat(121)] },
			{ key: keyOf('x'), title: 'X', folders: Array.from({ length: 501 }, (_, i) => `F${i}`) },
			{ key: keyOf('x'), title: 'X', folders: [], extra: true }
		];
		for (const input of bad)
			await expect(a.me.imports.prepare(input)).rejects.toThrow(InvalidInputError);
	});
});

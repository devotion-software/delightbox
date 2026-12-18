import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConflictError, InvalidInputError } from './errors.ts';
import { MAX_CATEGORIES } from './categories.ts';
import { makeAccount, testDataLayer } from './test-fixtures.ts';

// Album categories (owner, 18 Dec 2026). Tenancy: isolation.db.test.ts.

const env = testDataLayer();
afterAll(() => env.pool.end());

let a: Awaited<ReturnType<typeof makeAccount>>;
beforeAll(async () => {
	a = await makeAccount(env, 'Category Studio');
});

describe('album categories', () => {
	it('an album can be in several; lists count live albums only', async () => {
		const c = a.me.categories;
		const portraits = await c.create('  Portraits ');
		expect(portraits.name).toBe('Portraits');
		await c.setForAlbum(a.albumId, [a.categoryId, portraits.id, portraits.id]);
		await c.setForAlbum(a.secondAlbumId, [portraits.id]);
		expect((await c.forAlbum(a.albumId)).sort()).toEqual([a.categoryId, portraits.id].sort());
		const counts = Object.fromEntries((await c.list()).map((x) => [x.name, x.albumCount]));
		expect(counts).toEqual({ Portraits: 2, Weddings: 1 });

		// An album in Recently deleted leaves the counts, and comes back with its categories.
		await a.me.albums.delete(a.secondAlbumId);
		expect((await c.list()).find((x) => x.id === portraits.id)?.albumCount).toBe(1);
		await a.me.albums.restore(a.secondAlbumId);
		expect((await c.byAlbum()).get(a.secondAlbumId)).toEqual([portraits.id]);

		// An empty list takes the album out of every category.
		await c.setForAlbum(a.secondAlbumId, []);
		expect(await c.forAlbum(a.secondAlbumId)).toEqual([]);
	});

	it('names are unique ignoring case, trimmed, and not blank', async () => {
		const c = a.me.categories;
		await expect(c.create('WEDDINGS')).rejects.toThrow(ConflictError);
		await expect(c.create('   ')).rejects.toThrow(InvalidInputError);
		await expect(c.create('x'.repeat(61))).rejects.toThrow(InvalidInputError);
		const family = await c.create('Family');
		await expect(c.rename(family.id, 'weddings')).rejects.toThrow(ConflictError);
		await c.rename(family.id, 'Families');
		expect((await c.list()).map((x) => x.name)).toContain('Families');
	});

	it('deleting a category keeps its albums', async () => {
		const c = a.me.categories;
		const gone = await c.create('Old work');
		await c.setForAlbum(a.albumId, [gone.id]);
		await c.delete(gone.id);
		expect(await c.forAlbum(a.albumId)).toEqual([]);
		expect((await a.me.albums.get(a.albumId)).id).toBe(a.albumId);
	});

	it(`allows up to ${MAX_CATEGORIES}`, async () => {
		const b = await makeAccount(env, 'Many Categories');
		for (let i = (await b.me.categories.list()).length; i < MAX_CATEGORIES; i++)
			await b.me.categories.create(`Category ${i}`);
		await expect(b.me.categories.create('One more')).rejects.toThrow(/up to 50/);
	});

	it('account deletion removes categories', async () => {
		const gone = await makeAccount(env, 'Category Gone');
		await gone.me.purge.account();
		await expect(env.data.forPhotographer(gone.id).categories.list()).resolves.toEqual([]);
	});
});

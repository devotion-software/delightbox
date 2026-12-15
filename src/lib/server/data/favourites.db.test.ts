import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConflictError, InvalidInputError, NotFoundError } from './errors.ts';
import { MAX_LISTS_PER_ALBUM } from './favourites.ts';
import { favourite, favouriteList, photo } from './schema.ts';
import { insertPhoto, makeAccount, testDataLayer } from './test-fixtures.ts';

// Favourites (step 16): client lists by email or cookie token, and the photographer's view.

const env = testDataLayer();
afterAll(() => env.pool.end());

let a: Awaited<ReturnType<typeof makeAccount>>;
let b: Awaited<ReturnType<typeof makeAccount>>;
const fav = env.data.clientFavourites;
const inA = () => ({ albumId: a.albumId, photographerId: a.id });
let n = 0;
const token = () => `token-${n++}`.padEnd(64, 'x');

beforeAll(async () => {
	a = await makeAccount(env, 'Fav Studio A');
	b = await makeAccount(env, 'Fav Studio B');
});

describe('client favourites', () => {
	it('starts a cookie list only with a name, then adds and removes photos', async () => {
		const owner = { tokenHash: token() };
		await expect(fav.add(inA(), owner, a.photoIds[0])).rejects.toThrow('name_needed');
		await expect(fav.add(inA(), owner, a.photoIds[0], '  ')).rejects.toThrow(InvalidInputError);
		expect(await fav.get(inA(), owner)).toBeNull();

		expect(await fav.add(inA(), owner, a.photoIds[1], ' Ann Smith ')).toEqual({
			name: 'Ann Smith',
			photoIds: [a.photoIds[1]]
		});
		// Adding twice is harmless; no name is needed once the list exists.
		await fav.add(inA(), owner, a.photoIds[1]);
		const list = await fav.add(inA(), owner, a.photoIds[0]);
		expect(list?.photoIds).toEqual([a.photoIds[1], a.photoIds[0]]);

		expect((await fav.remove(inA(), owner, a.photoIds[1]))?.photoIds).toEqual([a.photoIds[0]]);
		expect(await fav.rename(inA(), owner, 'Ann and Ben')).toMatchObject({ name: 'Ann and Ben' });
	});

	it("an invited client's list follows their email and needs no name", async () => {
		const owner = { email: `kim@${a.id}.test` };
		expect(await fav.add(inA(), owner, a.photoIds[2])).toEqual({
			name: null,
			photoIds: [a.photoIds[2]]
		});
		// Their name is their email: there is nothing to rename.
		await expect(fav.rename(inA(), owner, 'Kim')).rejects.toThrow(NotFoundError);
	});

	it('refuses photos from another album or another photographer, and pending photos', async () => {
		const owner = { tokenHash: token() };
		await expect(fav.add(inA(), owner, b.photoIds[0], 'Mallory')).rejects.toThrow(NotFoundError);
		const other = await insertPhoto(env.db, a.id, a.secondAlbumId, null, 0);
		await expect(fav.add(inA(), owner, other, 'Mallory')).rejects.toThrow(NotFoundError);
		await expect(fav.add(inA(), owner, a.pendingPhotoId, 'Mallory')).rejects.toThrow(NotFoundError);
		// Naming B's album with A's photographer ID finds nothing either.
		await expect(
			fav.add({ albumId: b.albumId, photographerId: a.id }, owner, b.photoIds[0], 'Mallory')
		).rejects.toThrow(NotFoundError);
		expect(await fav.get(inA(), owner)).toBeNull();
	});

	it('a list belongs to one album: the same token sees nothing in another', async () => {
		const owner = { tokenHash: token() };
		await fav.add(inA(), owner, a.photoIds[0], 'Lee');
		expect(await fav.get({ albumId: a.secondAlbumId, photographerId: a.id }, owner)).toBeNull();
		expect(await fav.get({ albumId: b.albumId, photographerId: b.id }, owner)).toBeNull();
	});

	it(`allows at most ${MAX_LISTS_PER_ALBUM} lists per album`, async () => {
		const album = await a.me.albums.create({ title: 'Busy' });
		const p = await insertPhoto(env.db, a.id, album.id, null, 0);
		const where = { albumId: album.id, photographerId: a.id };
		await env.db.insert(favouriteList).values(
			Array.from({ length: MAX_LISTS_PER_ALBUM }, () => ({
				photographerId: a.id,
				albumId: album.id,
				tokenHash: token(),
				name: 'Filler'
			}))
		);
		await expect(fav.add(where, { tokenHash: token() }, p, 'One more')).rejects.toThrow(
			ConflictError
		);
	});

	it('deleting a photo takes it off every list', async () => {
		const p = await insertPhoto(env.db, a.id, a.albumId, null, 9);
		const owner = { tokenHash: token() };
		await fav.add(inA(), owner, p, 'Sam');
		await env.db.delete(photo).where(eq(photo.id, p));
		expect((await fav.get(inA(), owner))?.photoIds).toEqual([]);
		expect(await env.db.select().from(favourite).where(eq(favourite.photoId, p))).toEqual([]);
	});
});

describe("the photographer's favourites", () => {
	it('lists non-empty lists with names, emails and photos, and removes one', async () => {
		const album = await a.me.albums.create({ title: 'Picks' });
		const [p1, p2] = [
			await insertPhoto(env.db, a.id, album.id, null, 0),
			await insertPhoto(env.db, a.id, album.id, null, 1)
		];
		const where = { albumId: album.id, photographerId: a.id };
		const ann = { tokenHash: token() };
		await fav.add(where, ann, p2, 'Ann');
		await fav.add(where, ann, p1);
		await fav.add(where, { email: 'kim@example.com' }, p1);
		const emptied = { tokenHash: token() };
		await fav.add(where, emptied, p1, 'Changed mind');
		await fav.remove(where, emptied, p1);

		env.clock.now = new Date(Date.now() + 60_000);
		await fav.add(where, { email: 'kim@example.com' }, p2);
		env.clock.now = new Date();

		const lists = await a.me.favourites.list(album.id);
		expect(lists.map((l) => [l.name, l.email, l.photoIds])).toEqual([
			[null, 'kim@example.com', [p1, p2]],
			['Ann', null, [p2, p1]]
		]);

		await a.me.favourites.delete(album.id, lists[1].id);
		expect((await a.me.favourites.list(album.id)).length).toBe(1);
		expect(await fav.get(where, ann)).toBeNull();
		await expect(a.me.favourites.delete(album.id, lists[1].id)).rejects.toThrow(NotFoundError);
		// A list in another of A's albums cannot be removed through this one.
		await expect(a.me.favourites.delete(album.id, a.favouriteListId)).rejects.toThrow(
			NotFoundError
		);
	});
});

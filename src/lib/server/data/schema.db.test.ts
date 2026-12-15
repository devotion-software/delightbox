import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { startingDesign } from '../../design/starting-points.ts';
import { newId, newUrlKey } from '../ids.ts';
import { createDb } from './db.ts';
import { album, designPreset, folder, photo, photographer } from './schema.ts';

// These check the database-level backstops. The data layer (step 3) is the main guard.

const { db, pool } = createDb(process.env.TEST_DATABASE_URL!);
afterAll(() => pool.end());

/** Drizzle wraps driver errors; the MariaDB error is on `cause`. 1451/1452 = foreign key. */
async function expectForeignKeyError(promise: Promise<unknown>) {
	const error = await promise.then(
		() => null,
		(e: unknown) => e
	);
	expect(error, 'expected a foreign key error').toBeInstanceOf(Error);
	const cause = (error as Error & { cause?: { errno?: number } }).cause;
	expect([1451, 1452]).toContain(cause?.errno);
}

async function makePhotographer() {
	const id = newId();
	await db.insert(photographer).values({ id, slug: 'studio-' + id, businessName: 'Studio ' + id });
	return id;
}

async function makeAlbum(photographerId: string) {
	const id = newId();
	await db.insert(album).values({
		id,
		photographerId,
		title: 'Amelia & Tom',
		slug: 'amelia-tom',
		urlKey: newUrlKey(),
		design: startingDesign('editorial')
	});
	return id;
}

async function makeFolder(photographerId: string, albumId: string) {
	const id = newId();
	await db.insert(folder).values({ id, photographerId, albumId, name: 'Ceremony', position: 0 });
	return id;
}

async function makePhoto(photographerId: string, albumId: string, folderId: string | null = null) {
	const id = newId();
	await db.insert(photo).values({
		id,
		photographerId,
		albumId,
		folderId,
		position: 0,
		filename: 'IMG_2041.jpg',
		mimeType: 'image/jpeg',
		width: 6000,
		height: 4000,
		originalBytes: 24_000_000_000, // above 2^32, to prove bigint survives
		originalKey: `${photographerId}/${albumId}/${id}/original`,
		previewKey: `${photographerId}/${albumId}/${id}/preview`,
		thumbKey: `${photographerId}/${albumId}/${id}/thumb`
	});
	return id;
}

describe('column types on MariaDB', () => {
	it('reads the design back as a validated object', async () => {
		const p = await makePhotographer();
		const a = await makeAlbum(p);
		const [row] = await db.select().from(album).where(eq(album.id, a));
		expect(row.design).toEqual(startingDesign('editorial'));
	});

	it('refuses to store an invalid design', async () => {
		const p = await makePhotographer();
		const bad = { ...startingDesign('studio'), columns: 9 };
		await expect(
			db.insert(designPreset).values({ photographerId: p, name: 'Bad', design: bad })
		).rejects.toThrow();
	});

	it('keeps times as the same UTC instant, to the millisecond', async () => {
		const p = await makePhotographer();
		const a = await makeAlbum(p);
		const when = new Date('2026-06-14T23:30:15.123Z');
		await db.update(album).set({ expiresAt: when }).where(eq(album.id, a));
		const [row] = await db.select().from(album).where(eq(album.id, a));
		expect(row.expiresAt?.toISOString()).toBe(when.toISOString());
	});

	it('keeps file sizes above 4 GB exact', async () => {
		const p = await makePhotographer();
		const a = await makeAlbum(p);
		const ph = await makePhoto(p, a);
		const [row] = await db.select().from(photo).where(eq(photo.id, ph));
		expect(row.originalBytes).toBe(24_000_000_000);
	});
});

describe('tenancy backstops', () => {
	it("refuses a folder in another photographer's album", async () => {
		const owner = await makePhotographer();
		const intruder = await makePhotographer();
		const a = await makeAlbum(owner);
		await expectForeignKeyError(makeFolder(intruder, a));
	});

	it("refuses a photo in another photographer's album", async () => {
		const owner = await makePhotographer();
		const intruder = await makePhotographer();
		const a = await makeAlbum(owner);
		await expectForeignKeyError(makePhoto(intruder, a));
	});

	it('refuses a photo whose folder is in a different album', async () => {
		const p = await makePhotographer();
		const a1 = await makeAlbum(p);
		const a2 = await makeAlbum(p);
		const f2 = await makeFolder(p, a2);
		await expectForeignKeyError(makePhoto(p, a1, f2));
	});

	it('refuses to move an album to another photographer while it has photos', async () => {
		const owner = await makePhotographer();
		const other = await makePhotographer();
		const a = await makeAlbum(owner);
		await makePhoto(owner, a);
		await expectForeignKeyError(
			db.update(album).set({ photographerId: other }).where(eq(album.id, a))
		);
	});
});

describe('deleting', () => {
	it('an album with photos in folders cannot be deleted in one go', async () => {
		// Deliberate: the folder rule protects photos. Deletion code removes photos first
		// (it must anyway, to delete their stored files), then the rest cascades.
		const p = await makePhotographer();
		const a = await makeAlbum(p);
		const f = await makeFolder(p, a);
		await makePhoto(p, a, f);
		await expectForeignKeyError(db.delete(album).where(eq(album.id, a)));
	});

	it('deleting photos first, then the album, removes everything, even with a cover set', async () => {
		const p = await makePhotographer();
		const a = await makeAlbum(p);
		const f = await makeFolder(p, a);
		const ph = await makePhoto(p, a, f);
		await makePhoto(p, a);
		await db.update(album).set({ coverPhotoId: ph }).where(eq(album.id, a));

		await db.delete(photo).where(eq(photo.albumId, a));
		await db.delete(album).where(eq(album.id, a));

		expect(await db.select().from(folder).where(eq(folder.albumId, a))).toHaveLength(0);
		expect(await db.select().from(photo).where(eq(photo.albumId, a))).toHaveLength(0);
	});

	it('deleting the cover photo clears the cover', async () => {
		const p = await makePhotographer();
		const a = await makeAlbum(p);
		const ph = await makePhoto(p, a);
		await db.update(album).set({ coverPhotoId: ph }).where(eq(album.id, a));
		await db.delete(photo).where(eq(photo.id, ph));
		const [row] = await db.select().from(album).where(eq(album.id, a));
		expect(row.coverPhotoId).toBeNull();
	});

	it('a folder with photos cannot be deleted until they are moved', async () => {
		const p = await makePhotographer();
		const a = await makeAlbum(p);
		const f = await makeFolder(p, a);
		await makePhoto(p, a, f);
		await expectForeignKeyError(db.delete(folder).where(eq(folder.id, f)));
	});

	it('deleting photos, then the photographer, removes everything they own', async () => {
		const p = await makePhotographer();
		const a = await makeAlbum(p);
		const f = await makeFolder(p, a);
		await makePhoto(p, a, f);
		await db
			.insert(designPreset)
			.values({ photographerId: p, name: 'Mine', design: startingDesign('cinematic') });

		await db.delete(photo).where(eq(photo.photographerId, p));
		await db.delete(photographer).where(eq(photographer.id, p));

		for (const table of [album, folder, photo, designPreset]) {
			expect(await db.select().from(table).where(eq(table.photographerId, p))).toHaveLength(0);
		}
	});
});

import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { startingDesign } from '../../design/starting-points.ts';
import { ConflictError, InvalidInputError, NotFoundError } from './errors.ts';
import { album } from './schema.ts';
import { insertPhoto, makeAccount, testDataLayer, uploadInput } from './test-fixtures.ts';

const env = testDataLayer();
afterAll(() => env.pool.end());

const DAY = 24 * 60 * 60 * 1000;
const fails = (p: Promise<unknown>) =>
	p.then(
		() => null,
		(e: unknown) => e
	);

describe('photographers', () => {
	it('derives a unique slug from the business name', async () => {
		const name = `Nörth Light & Co ${Date.now()}`;
		const first = await env.data.createPhotographer({ businessName: name });
		const second = await env.data.createPhotographer({ businessName: name });
		expect(first.slug).toMatch(/^north-light-and-co-\d+$/);
		expect(second.slug).toBe(`${first.slug}-2`);
	});

	it('never takes a reserved word as a slug', async () => {
		const { slug } = await env.data.createPhotographer({ businessName: 'Admin' });
		expect(slug).toMatch(/^admin-studio(-\d+)?$/);
	});

	it('rejects a non-hex brand colour', async () => {
		const p = await makeAccount(env, 'Colour');
		expect(await fails(p.me.photographer.update({ brandColour: 'red' }))).toBeInstanceOf(
			InvalidInputError
		);
	});
});

describe('albums', () => {
	it('creates with a slug, an 8-character key and the chosen starting point', async () => {
		const p = await makeAccount(env, 'Create');
		const a = await p.me.albums.create({ title: 'Amelia & Tom', startingPoint: 'cinematic' });
		expect(a.slug).toBe('amelia-and-tom');
		expect(a.urlKey).toMatch(/^[0-9a-z]{8}$/);
		expect(a.status).toBe('draft');
		expect(a.design).toEqual(startingDesign('cinematic'));
	});

	it('defaults to Editorial, and can start from a preset', async () => {
		const p = await makeAccount(env, 'Preset');
		expect((await p.me.albums.create({ title: 'X' })).design).toEqual(startingDesign('editorial'));
		const fromPreset = await p.me.albums.create({ title: 'Y', presetId: p.presetId });
		expect(fromPreset.design).toEqual(startingDesign('cinematic'));
	});

	it('changes the slug with the title but keeps the key', async () => {
		const p = await makeAccount(env, 'Rename');
		const before = await p.me.albums.get(p.albumId);
		const after = await p.me.albums.update(p.albumId, { title: 'Harper Family' });
		expect(after.slug).toBe('harper-family');
		expect(after.urlKey).toBe(before.urlKey);
	});

	it('lists photo counts and total size', async () => {
		const p = await makeAccount(env, 'Counts');
		const rows = await p.me.albums.list();
		const main = rows.find((r) => r.id === p.albumId)!;
		expect(main.photoCount).toBe(4);
		expect(main.totalBytes).toBe(4 * 20_000_000);
		expect(rows.find((r) => r.id === p.secondAlbumId)!.photoCount).toBe(0);
		expect(rows.map((r) => r.id)).not.toContain(p.deletedAlbumId);
	});

	it('only accepts a cover from the same album', async () => {
		const p = await makeAccount(env, 'Cover');
		const other = await insertPhoto(env.db, p.id, p.secondAlbumId, null, 0);
		expect(await fails(p.me.albums.setCover(p.albumId, { photoId: other }))).toBeInstanceOf(
			NotFoundError
		);
		await p.me.albums.setCover(p.albumId, { photoId: p.photoIds[2], focalX: 10 });
		const a = await p.me.albums.get(p.albumId);
		expect([a.coverPhotoId, a.coverFocalX, a.coverFocalY]).toEqual([p.photoIds[2], 10, 60]);
	});

	it('rejects an invalid design', async () => {
		const p = await makeAccount(env, 'Design');
		const bad = {
			...startingDesign('studio'),
			colors: { background: 'url(x)', text: '#000000', accent: '#000000' }
		};
		expect(await fails(p.me.albums.setDesign(p.albumId, bad))).toBeInstanceOf(InvalidInputError);
	});

	it('will not publish an album without finished photos', async () => {
		const p = await makeAccount(env, 'Empty');
		const empty = await p.me.albums.create({ title: 'Nothing yet' });
		const error = await fails(p.me.albums.setStatus(empty.id, 'published'));
		expect(error).toBeInstanceOf(ConflictError);
		expect((error as ConflictError).code).toBe('empty_album');
		await p.me.albums.setStatus(empty.id, 'draft');
	});

	it('changes only the focal point when no photo is given', async () => {
		const p = await makeAccount(env, 'Focal');
		const before = await p.me.albums.get(p.albumId);
		await p.me.albums.setCover(p.albumId, { focalX: 20, focalY: 80 });
		const after = await p.me.albums.get(p.albumId);
		expect([after.coverPhotoId, after.coverFocalX, after.coverFocalY]).toEqual([
			before.coverPhotoId,
			20,
			80
		]);
	});

	it('keeps the first publish time when republished', async () => {
		const p = await makeAccount(env, 'Publish');
		const first = (await p.me.albums.get(p.albumId)).publishedAt;
		await p.me.albums.setStatus(p.albumId, 'draft');
		await p.me.albums.setStatus(p.albumId, 'published');
		expect((await p.me.albums.get(p.albumId)).publishedAt).toEqual(first);
	});
});

describe('deleting and restoring albums', () => {
	it('hides a deleted album from everything but listDeleted and restore', async () => {
		const p = await makeAccount(env, 'Hide');
		await p.me.albums.delete(p.albumId);
		expect(await fails(p.me.albums.get(p.albumId))).toBeInstanceOf(NotFoundError);
		expect(await fails(p.me.folders.list(p.albumId))).toBeInstanceOf(NotFoundError);
		expect(await fails(p.me.photos.list(p.albumId))).toBeInstanceOf(NotFoundError);
		expect(await fails(p.me.folders.rename(p.folderIds[0], 'x'))).toBeInstanceOf(NotFoundError);
		expect((await p.me.albums.listDeleted()).map((a) => a.id)).toContain(p.albumId);

		await p.me.albums.restore(p.albumId);
		expect((await p.me.albums.get(p.albumId)).deletedAt).toBeNull();
		expect(await p.me.photos.list(p.albumId)).toHaveLength(4);
	});

	it('cannot restore after 30 days', async () => {
		const p = await makeAccount(env, 'Window');
		const start = env.clock.now;
		try {
			await p.me.albums.delete(p.albumId);
			env.clock.now = new Date(start.getTime() + 29 * DAY);
			expect((await p.me.albums.listDeleted()).map((a) => a.id)).toContain(p.albumId);

			env.clock.now = new Date(start.getTime() + 30 * DAY + 1000);
			expect((await p.me.albums.listDeleted()).map((a) => a.id)).not.toContain(p.albumId);
			expect(await fails(p.me.albums.restore(p.albumId))).toBeInstanceOf(NotFoundError);
		} finally {
			env.clock.now = start;
		}
	});

	it('cannot restore a live album', async () => {
		const p = await makeAccount(env, 'Live');
		expect(await fails(p.me.albums.restore(p.albumId))).toBeInstanceOf(NotFoundError);
	});
});

describe('folders', () => {
	it('adds folders at the end and reorders them', async () => {
		const p = await makeAccount(env, 'Folders');
		const f3 = await p.me.folders.create(p.albumId, 'Party');
		expect(f3.position).toBe(2);
		await p.me.folders.reorder(p.albumId, [f3.id, p.folderIds[1], p.folderIds[0]]);
		const rows = await p.me.folders.list(p.albumId);
		expect(rows.map((f) => f.id)).toEqual([f3.id, p.folderIds[1], p.folderIds[0]]);
		expect(rows.map((f) => f.photoCount)).toEqual([0, 1, 2]);
	});

	it('refuses a reorder that leaves a folder out or repeats one', async () => {
		const p = await makeAccount(env, 'Partial');
		expect(await fails(p.me.folders.reorder(p.albumId, [p.folderIds[0]]))).toBeInstanceOf(
			ConflictError
		);
		expect(
			await fails(p.me.folders.reorder(p.albumId, [p.folderIds[0], p.folderIds[0]]))
		).toBeInstanceOf(InvalidInputError);
	});

	it('keeps photos when a folder is deleted, moving them to the end of the loose photos', async () => {
		const p = await makeAccount(env, 'Keep');
		await p.me.folders.delete(p.folderIds[0]);
		const photos = await p.me.photos.list(p.albumId);
		expect(photos).toHaveLength(4);
		const loose = photos.filter((x) => x.folderId === null).sort((x, y) => x.position - y.position);
		expect(loose.map((x) => x.id)).toEqual([...p.loosePhotos, ...p.folder1Photos]);
		expect((await p.me.folders.list(p.albumId)).map((f) => f.id)).toEqual([p.folderIds[1]]);
	});

	it('rejects a blank or over-long name', async () => {
		const p = await makeAccount(env, 'Names');
		expect(await fails(p.me.folders.create(p.albumId, '   '))).toBeInstanceOf(InvalidInputError);
		expect(await fails(p.me.folders.rename(p.folderIds[0], 'x'.repeat(121)))).toBeInstanceOf(
			InvalidInputError
		);
	});
});

describe('photos', () => {
	const group = async (p: Awaited<ReturnType<typeof makeAccount>>, folderId: string | null) =>
		(await p.me.photos.list(p.albumId))
			.filter((x) => x.folderId === folderId)
			.sort((x, y) => x.position - y.position)
			.map((x) => x.id);

	const place = (
		p: Awaited<ReturnType<typeof makeAccount>>,
		photoIds: string[],
		folderId: string | null,
		beforePhotoId: string | null = null
	) => p.me.photos.place(p.albumId, { photoIds, folderId, beforePhotoId });

	it('reorders within a group', async () => {
		const p = await makeAccount(env, 'Reorder');
		const [first, second] = p.folder1Photos;
		await place(p, [second], p.folderIds[0], first);
		expect(await group(p, p.folderIds[0])).toEqual([second, first]);
		await place(p, [second], p.folderIds[0]);
		expect(await group(p, p.folderIds[0])).toEqual([first, second]);
	});

	it('moves photos into another folder at a given place, in the order given', async () => {
		const p = await makeAccount(env, 'Move');
		const [only] = p.folder2Photos;
		await place(p, [p.folder1Photos[1], p.loosePhotos[0]], p.folderIds[1], only);
		expect(await group(p, p.folderIds[1])).toEqual([p.folder1Photos[1], p.loosePhotos[0], only]);
		expect(await group(p, null)).toEqual([]);
		expect(await group(p, p.folderIds[0])).toEqual([p.folder1Photos[0]]);
		// Out of folders, to the end.
		await place(p, [only], null);
		expect(await group(p, null)).toEqual([only]);
	});

	it('refuses a place next to a photo that has moved meanwhile', async () => {
		const p = await makeAccount(env, 'Stale');
		const e = await fails(place(p, [p.loosePhotos[0]], p.folderIds[0], p.folder2Photos[0]));
		expect(e).toBeInstanceOf(ConflictError);
		expect((e as ConflictError).code).toBe('stale_position');
		expect(await group(p, null)).toEqual(p.loosePhotos);
	});

	it('refuses repeats, placing a photo before itself, and unfinished uploads', async () => {
		const p = await makeAccount(env, 'PlaceBad');
		const x = p.folder1Photos[0];
		expect(await fails(place(p, [x, x], null))).toBeInstanceOf(InvalidInputError);
		expect(await fails(place(p, [x], p.folderIds[0], x))).toBeInstanceOf(InvalidInputError);
		expect(await fails(place(p, [], null))).toBeInstanceOf(InvalidInputError);
		expect(await fails(place(p, [p.pendingPhotoId], null))).toBeInstanceOf(NotFoundError);
		expect(await fails(place(p, [x], null, p.pendingPhotoId))).toBeInstanceOf(NotFoundError);
	});

	it("will not move a photo into another album's folder", async () => {
		const p = await makeAccount(env, 'Albums');
		const f = await p.me.folders.create(p.secondAlbumId, 'Elsewhere');
		expect(await fails(place(p, [p.photoIds[0]], f.id))).toBeInstanceOf(NotFoundError);
	});
});

describe('presets', () => {
	it('lists by name, renames and deletes', async () => {
		const p = await makeAccount(env, 'Presets');
		const id = await p.me.presets.create('Airy', startingDesign('editorial'));
		expect((await p.me.presets.list()).map((x) => x.name)).toEqual(['Airy', 'Dark']);
		await p.me.presets.rename(id, 'Bright');
		await p.me.presets.delete(p.presetId);
		expect((await p.me.presets.list()).map((x) => x.name)).toEqual(['Bright']);
	});

	it('rejects an invalid design', async () => {
		const p = await makeAccount(env, 'BadPreset');
		expect(await fails(p.me.presets.create('Bad', { version: 1 }))).toBeInstanceOf(
			InvalidInputError
		);
	});
});

describe('purging', () => {
	it('deletes an album with folders and returns every stored file', async () => {
		const p = await makeAccount(env, 'Purge');
		const keys = await p.me.purge.album(p.albumId);
		expect(keys).toHaveLength(5 * 3); // four photos and one unfinished upload
		expect(keys.every((k) => k.startsWith(`${p.id}/${p.albumId}/`))).toBe(true);
		expect(await env.db.select().from(album).where(eq(album.id, p.albumId))).toHaveLength(0);
	});

	it('can purge a deleted album', async () => {
		const p = await makeAccount(env, 'PurgeDeleted');
		expect(await p.me.purge.album(p.deletedAlbumId)).toEqual([]);
	});
});

describe('client gallery lookup', () => {
	it('finds a published album by key, without any access secrets', async () => {
		const p = await makeAccount(env, 'Lookup');
		const g = await env.data.findGalleryByKey(p.urlKey);
		expect(g?.albumId).toBe(p.albumId);
		expect(g?.businessName).toBe('Lookup');
		expect(Object.keys(g!).filter((k) => /hash|secret|token|pin|password/i.test(k))).toEqual([]);
	});

	it('does not find drafts, deleted or expired albums, or malformed keys', async () => {
		const p = await makeAccount(env, 'Hidden');
		await p.me.albums.setStatus(p.albumId, 'draft');
		expect(await env.data.findGalleryByKey(p.urlKey)).toBeNull();

		await p.me.albums.setStatus(p.albumId, 'published');
		await env.db
			.update(album)
			.set({ expiresAt: new Date(env.clock.now.getTime() - 1000) })
			.where(eq(album.id, p.albumId));
		expect(await env.data.findGalleryByKey(p.urlKey)).toBeNull();

		await env.db.update(album).set({ expiresAt: null }).where(eq(album.id, p.albumId));
		await p.me.albums.delete(p.albumId);
		expect(await env.data.findGalleryByKey(p.urlKey)).toBeNull();

		for (const bad of ['', 'ABCDEFGH', "x' or '1", p.urlKey + 'x']) {
			expect(await env.data.findGalleryByKey(bad)).toBeNull();
		}
	});
});

describe('stored bytes', () => {
	it('counts every original, including albums in Recently deleted, and only this account', async () => {
		env.clock.now = new Date();
		const { id } = await env.data.createPhotographer({ businessName: 'Bytes Studio' });
		const me = env.data.forPhotographer(id);
		expect(await me.albums.storedBytes()).toBe(0);

		const kept = await me.albums.create({ title: 'Kept' });
		const binned = await me.albums.create({ title: 'Binned' });
		await insertPhoto(env.db, id, kept.id, null, 0);
		await insertPhoto(env.db, id, binned.id, null, 0);
		await me.albums.delete(binned.id);
		await makeAccount(env, 'Someone Else'); // their photos must not count

		expect(await me.albums.storedBytes()).toBe(40_000_000); // 2 × 20 MB fixtures
	});
});

describe('uploads', () => {
	it('starts pending, hidden from lists and totals, then becomes ready and the cover', async () => {
		const { id } = await env.data.createPhotographer({ businessName: 'Upload Studio' });
		const me = env.data.forPhotographer(id);
		const albumRow = await me.albums.create({ title: 'Fresh' });

		const started = await me.uploads.start(albumRow.id, uploadInput('IMG_1.jpg'));
		expect(started.resumed).toBe(false);
		expect(started.photo).toMatchObject({ uploadStatus: 'pending', filename: 'IMG_1.jpg' });
		expect(started.photo.originalKey).toBe(`${id}/${albumRow.id}/${started.photo.id}/original.jpg`);
		expect(await me.photos.list(albumRow.id)).toEqual([]);
		expect((await me.albums.list())[0]).toMatchObject({ photoCount: 0, totalBytes: 0 });
		expect(await me.albums.storedBytes()).toBe(0);
		expect(
			await fails(me.albums.setCover(albumRow.id, { photoId: started.photo.id }))
		).toBeInstanceOf(NotFoundError);

		// The same file again resumes; a different file with the same name is a new upload.
		const again = await me.uploads.start(albumRow.id, uploadInput('IMG_1.jpg'));
		expect(again).toMatchObject({ resumed: true, photo: { id: started.photo.id } });
		expect(await me.uploads.listPending(albumRow.id)).toHaveLength(1);

		await me.uploads.setMultipart(started.photo.id, 'mp-1', 8 * 1024 * 1024);
		expect((await me.uploads.get(started.photo.id)).upload).toMatchObject({ multipartId: 'mp-1' });

		await me.uploads.finish(started.photo.id, 'image/jpeg');
		expect(await fails(me.uploads.get(started.photo.id))).toBeInstanceOf(NotFoundError);
		expect((await me.photos.list(albumRow.id)).map((p) => p.id)).toEqual([started.photo.id]);
		expect((await me.albums.get(albumRow.id)).coverPhotoId).toBe(started.photo.id);
		expect(await me.albums.storedBytes()).toBe(20_000_000);

		// Now it is in the album, the same file is refused.
		const dup = await fails(me.uploads.start(albumRow.id, uploadInput('IMG_1.jpg')));
		expect(dup).toBeInstanceOf(ConflictError);
		expect((dup as ConflictError).code).toBe('duplicate');

		// A second photo does not take over the cover.
		const second = await me.uploads.start(albumRow.id, uploadInput('IMG_2.jpg'));
		await me.uploads.finish(second.photo.id, 'image/jpeg');
		expect((await me.albums.get(albumRow.id)).coverPhotoId).toBe(started.photo.id);
		expect((await me.photos.list(albumRow.id)).map((p) => p.position)).toEqual([0, 1]);
	});

	it('takes any file up to 100 GB, without a preview, and never makes it the cover', async () => {
		const { id } = await env.data.createPhotographer({ businessName: 'Files Studio' });
		const me = env.data.forPhotographer(id);
		const albumRow = await me.albums.create({ title: 'Everything' });
		const noPreview = {
			hasPreview: false,
			contentType: 'application/octet-stream' as const,
			previewBytes: 0,
			thumbBytes: 0,
			width: 0,
			height: 0
		};

		const film = await me.uploads.start(
			albumRow.id,
			uploadInput('First dance.MOV', { ...noPreview, originalBytes: 100_000_000_000 })
		);
		expect(film.photo).toMatchObject({
			hasPreview: false,
			mimeType: 'application/octet-stream',
			originalBytes: 100_000_000_000
		});
		expect(film.photo.originalKey).toMatch(/\/original\.mov$/);
		const done = await me.uploads.finish(film.photo.id, 'video/quicktime');
		expect(done.mimeType).toBe('video/quicktime');
		const [listed] = await me.photos.list(albumRow.id);
		expect(listed).toMatchObject({ mimeType: 'video/quicktime', hasPreview: false });
		// Not the cover, and cannot be made it.
		expect((await me.albums.get(albumRow.id)).coverPhotoId).toBeNull();
		expect(await fails(me.albums.setCover(albumRow.id, { photoId: film.photo.id }))).toBeInstanceOf(
			NotFoundError
		);

		// The first photo with a preview becomes the cover, even after the file.
		const raw = await me.uploads.start(albumRow.id, uploadInput('DSC_1.NEF'));
		expect(raw.photo.originalKey).toMatch(/\/original\.nef$/);
		await me.uploads.finish(raw.photo.id, 'image/x-nikon-nef');
		expect((await me.albums.get(albumRow.id)).coverPhotoId).toBe(raw.photo.id);

		// Deleting it leaves no cover: the file cannot be one.
		await me.photos.delete(albumRow.id, [raw.photo.id]);
		expect((await me.albums.get(albumRow.id)).coverPhotoId).toBeNull();
	});

	it('refuses preview sizes that do not match whether there is a preview', async () => {
		const { id } = await env.data.createPhotographer({ businessName: 'Sizes Studio' });
		const me = env.data.forPhotographer(id);
		const albumRow = await me.albums.create({ title: 'Sizes' });
		for (const input of [
			uploadInput('a.jpg', { width: 0 }),
			uploadInput('b.jpg', { previewBytes: 0 }),
			uploadInput('c.pdf', { hasPreview: false }),
			uploadInput('d.pdf', { hasPreview: false, previewBytes: 0, thumbBytes: 0 }),
			uploadInput('e.pdf', { contentType: 'text/html' as 'image/jpeg' })
		]) {
			expect(await fails(me.uploads.start(albumRow.id, input))).toBeInstanceOf(InvalidInputError);
		}
	});

	it('records the metadata removed, and drops the date taken when dates were removed', async () => {
		const { id } = await env.data.createPhotographer({ businessName: 'Plain Studio' });
		const me = env.data.forPhotographer(id);
		const albumRow = await me.albums.create({ title: 'Plain' });
		const takenAt = '2026-06-14T13:05:00Z';
		const kept = await me.uploads.start(
			albumRow.id,
			uploadInput('IMG_1.jpg', { takenAt, metadataRemoved: ['location'] })
		);
		expect(kept.photo).toMatchObject({ metadataRemoved: ['location'] });
		expect(kept.photo.takenAt?.toISOString()).toBe('2026-06-14T13:05:00.000Z');
		const dropped = await me.uploads.start(
			albumRow.id,
			uploadInput('IMG_2.jpg', { takenAt, metadataRemoved: ['location', 'dates'] })
		);
		expect(dropped.photo).toMatchObject({ takenAt: null, metadataRemoved: ['location', 'dates'] });
		const old = await me.uploads.start(albumRow.id, uploadInput('IMG_3.jpg'));
		expect(old.photo.metadataRemoved).toBeNull();
		expect(
			await fails(
				me.uploads.start(
					albumRow.id,
					uploadInput('IMG_4.jpg', { metadataRemoved: ['gps' as 'location'] })
				)
			)
		).toBeInstanceOf(InvalidInputError);
	});

	it('cancelling returns the files to delete and the multipart upload to abort', async () => {
		const { id } = await env.data.createPhotographer({ businessName: 'Cancel Studio' });
		const me = env.data.forPhotographer(id);
		const albumRow = await me.albums.create({ title: 'Oops' });
		const { photo: p } = await me.uploads.start(albumRow.id, uploadInput('IMG_9.jpg'));
		await me.uploads.setMultipart(p.id, 'mp-9', 8 * 1024 * 1024);
		const result = await me.uploads.cancel(p.id);
		expect(result.keys).toEqual([p.originalKey, p.previewKey, p.thumbKey]);
		expect(result.multipart).toEqual({ key: p.originalKey, multipartId: 'mp-9' });
		expect(await me.uploads.listPending(albumRow.id)).toEqual([]);
	});

	it('refuses bad sizes, a folder from another album and uploads into a deleted album', async () => {
		const { id } = await env.data.createPhotographer({ businessName: 'Strict Studio' });
		const me = env.data.forPhotographer(id);
		const one = await me.albums.create({ title: 'One' });
		const two = await me.albums.create({ title: 'Two' });
		const folderInTwo = await me.folders.create(two.id, 'Elsewhere');
		expect(
			await fails(
				me.uploads.start(one.id, uploadInput('big.mp4', { originalBytes: 100_000_000_001 }))
			)
		).toBeInstanceOf(InvalidInputError);
		expect(
			await fails(me.uploads.start(one.id, uploadInput('x.jpg', { folderId: folderInTwo.id })))
		).toBeInstanceOf(NotFoundError);
		const { photo: p } = await me.uploads.start(one.id, uploadInput('late.jpg'));
		await me.albums.delete(one.id);
		expect(await fails(me.uploads.finish(p.id, 'image/jpeg'))).toBeInstanceOf(NotFoundError);
		expect(await fails(me.uploads.start(one.id, uploadInput('y.jpg')))).toBeInstanceOf(
			NotFoundError
		);
	});

	it('deleting the cover photo makes the first remaining photo the cover', async () => {
		const p = await makeAccount(env, 'CoverDelete');
		// makeAccount's cover is the first photo of the first folder; the loose photo comes first.
		const keys = await p.me.photos.delete(p.albumId, [p.folder1Photos[0]]);
		expect(keys).toHaveLength(3);
		expect((await p.me.albums.get(p.albumId)).coverPhotoId).toBe(p.loosePhotos[0]);
		expect(await fails(p.me.photos.delete(p.albumId, [p.pendingPhotoId]))).toBeInstanceOf(
			NotFoundError
		);
	});
});

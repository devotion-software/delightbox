import { expect, test, type APIRequestContext } from '@playwright/test';
import { readJpeg } from '../src/lib/jpeg/read.ts';
import { apiToken, createAccount, photoRows } from './helpers.ts';
import { makePhoto, storage, stored, type TestPhoto } from './photos.ts';

// The upload API as a native app would use it: start, send files to storage, complete.

type Instructions = {
	photoId: string;
	resumed: boolean;
	preview: { url: string; contentType: string };
	thumb: { url: string; contentType: string };
	original:
		| { url: string; contentType: string; multipart?: undefined }
		| { multipart: true; partBytes: number; partCount: number; uploadedParts: number[] };
};

function client(request: APIRequestContext, token: string) {
	const headers = { authorization: `Bearer ${token}` };
	return {
		get: (path: string) => request.get(`/api/v1${path}`, { headers }),
		post: (path: string, data?: object) =>
			request.post(`/api/v1${path}`, { headers, data: data ?? {} }),
		put: (path: string, data: object) => request.put(`/api/v1${path}`, { headers, data }),
		patch: (path: string, data: object) => request.patch(`/api/v1${path}`, { headers, data }),
		delete: (path: string) => request.delete(`/api/v1${path}`, { headers })
	};
}
type Client = ReturnType<typeof client>;

const sendTo = async (url: string, body: Buffer, contentType?: string) => {
	const res = await fetch(url, {
		method: 'PUT',
		body: new Uint8Array(body),
		headers: contentType ? { 'content-type': contentType } : {}
	});
	expect(res.status, url).toBe(200);
};

/** A small stand-in preview and thumbnail (any real JPEG will do for the checks). */
const startBody = (photo: TestPhoto, small: TestPhoto, extra: object = {}) => ({
	filename: photo.name,
	fingerprint: `${photo.buffer.length}-1`,
	originalBytes: photo.buffer.length,
	previewBytes: small.buffer.length,
	thumbBytes: small.buffer.length,
	width: 1200,
	height: 800,
	takenAt: '2026-06-14T13:05:00Z',
	...extra
});

async function sendAll(
	api: Client,
	albumId: string,
	photo: TestPhoto,
	small: TestPhoto,
	extra: object = {}
): Promise<Instructions> {
	const res = await api.post(`/albums/${albumId}/uploads`, startBody(photo, small, extra));
	expect([200, 201]).toContain(res.status());
	const { upload } = (await res.json()) as { upload: Instructions };
	await sendTo(upload.preview.url, small.buffer, 'image/jpeg');
	await sendTo(upload.thumb.url, small.buffer, 'image/jpeg');
	const original = upload.original;
	if (!original.multipart) {
		await sendTo(original.url, photo.buffer, 'image/jpeg');
	} else {
		const wanted = Array.from({ length: original.partCount }, (_, i) => i + 1).filter(
			(n) => !original.uploadedParts.includes(n)
		);
		const links = (await (
			await api.post(`/albums/${albumId}/uploads/${upload.photoId}/parts`, { partNumbers: wanted })
		).json()) as { parts: { partNumber: number; url: string }[] };
		for (const { partNumber, url } of links.parts) {
			const from = (partNumber - 1) * original.partBytes;
			await sendTo(url, photo.buffer.subarray(from, from + original.partBytes));
		}
	}
	return upload;
}

async function newAlbum(api: Client, title = 'Uploads') {
	const res = await api.post('/albums', { title });
	return ((await res.json()) as { album: { id: string } }).album.id;
}

test('a small and a multipart upload: location removed by the client is accepted, photos listed', async ({
	page,
	request
}) => {
	const api = client(request, await apiToken((await createAccount()).email));
	const albumId = await newAlbum(api);
	const small = await makePhoto(page, 'small.jpg', { width: 400, height: 267, gps: false });

	const clean = await makePhoto(page, 'IMG_0001.jpg', { gps: false });
	const one = await sendAll(api, albumId, clean, small);
	expect(one.original.multipart).toBeUndefined();
	expect((await api.post(`/albums/${albumId}/uploads/${one.photoId}/complete`)).status()).toBe(200);

	const big = await makePhoto(page, 'IMG_0002.jpg', { gps: false, padTo: 17 * 1024 * 1024 });
	const two = await sendAll(api, albumId, big, small);
	expect(two.original).toMatchObject({ multipart: true, partCount: 3, uploadedParts: [] });
	expect((await api.post(`/albums/${albumId}/uploads/${two.photoId}/complete`)).status()).toBe(200);

	const rows = await photoRows(albumId);
	expect(rows.map((r) => r.upload_status)).toEqual(['ready', 'ready']);
	expect((await storage.describe(rows[1].original_key))?.bytes).toBe(big.buffer.length);

	const list = (await (await api.get(`/albums/${albumId}/photos`)).json()) as {
		photos: { id: string; filename: string; thumbUrl: string }[];
	};
	expect(list.photos.map((p) => p.filename)).toEqual(['IMG_0001.jpg', 'IMG_0002.jpg']);
	// The thumbnail link works, without signing in (it is the expiring link itself).
	const thumb = await fetch(list.photos[0].thumbUrl);
	expect(thumb.status).toBe(200);
	// The album's cover is the first photo; the dashboard data shows it.
	const album = (await (await api.get(`/albums/${albumId}`)).json()) as {
		album: { coverPhotoId: string; photoCount: number };
	};
	expect(album.album).toMatchObject({ coverPhotoId: one.photoId });

	// Same file again: refused as a duplicate.
	const dup = await api.post(`/albums/${albumId}/uploads`, startBody(clean, small));
	expect(dup.status()).toBe(409);
	expect(await dup.json()).toMatchObject({ error: 'duplicate' });
});

test('an original that still has GPS is rejected and its files removed, unless the album keeps location', async ({
	page,
	request
}) => {
	const api = client(request, await apiToken((await createAccount()).email));
	const albumId = await newAlbum(api);
	const small = await makePhoto(page, 'small.jpg', { width: 400, height: 267, gps: false });
	const withGps = await makePhoto(page, 'IMG_GPS.jpg', { gps: true });

	const upload = await sendAll(api, albumId, withGps, small);
	const [row] = await photoRows(albumId);
	const res = await api.post(`/albums/${albumId}/uploads/${upload.photoId}/complete`);
	expect(res.status()).toBe(422);
	expect(await res.json()).toMatchObject({ error: 'rejected_file', reason: 'location_data' });
	expect(await photoRows(albumId)).toEqual([]);
	await expect.poll(() => storage.describe(row.original_key)).toBeNull(); // deleted by the queue, moments later
	await expect.poll(() => storage.describe(row.thumb_key)).toBeNull(); // deleted by the queue, moments later

	// With "keep location" on, the same file is accepted and keeps its GPS.
	expect((await api.patch(`/albums/${albumId}`, { keepLocation: true })).status()).toBe(200);
	const kept = await sendAll(api, albumId, withGps, small);
	expect((await api.post(`/albums/${albumId}/uploads/${kept.photoId}/complete`)).status()).toBe(
		200
	);
	const [keptRow] = await photoRows(albumId);
	expect(readJpeg((await stored(keptRow.original_key))!).exifGps).toBe(true);
});

test('incomplete, wrong-size and non-JPEG uploads are refused', async ({ page, request }) => {
	const api = client(request, await apiToken((await createAccount()).email));
	const albumId = await newAlbum(api);
	const small = await makePhoto(page, 'small.jpg', { width: 400, height: 267, gps: false });
	const photo = await makePhoto(page, 'IMG_A.jpg', { gps: false });

	// Nothing sent yet: 409, and the upload stays so the client can send the files.
	const res = await api.post(`/albums/${albumId}/uploads`, startBody(photo, small));
	const { upload } = (await res.json()) as { upload: Instructions };
	const early = await api.post(`/albums/${albumId}/uploads/${upload.photoId}/complete`);
	expect(early.status()).toBe(409);
	expect(await early.json()).toMatchObject({
		error: 'incomplete_upload',
		missing: ['original', 'preview', 'thumb']
	});

	// Declared one size, sent another.
	await sendTo(upload.preview.url, small.buffer, 'image/jpeg');
	await sendTo(upload.thumb.url, small.buffer, 'image/jpeg');
	await sendTo(
		(upload.original as { url: string }).url,
		photo.buffer.subarray(0, 5000),
		'image/jpeg'
	);
	const short = await api.post(`/albums/${albumId}/uploads/${upload.photoId}/complete`);
	expect(short.status()).toBe(422);
	expect(await short.json()).toMatchObject({ reason: 'wrong_size' });

	// A PNG (or anything else) with a .jpg name.
	const png = {
		name: 'fake.jpg',
		mimeType: 'image/jpeg',
		buffer: Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), photo.buffer.subarray(4)])
	};
	const fake = await sendAll(api, albumId, png, small);
	const refused = await api.post(`/albums/${albumId}/uploads/${fake.photoId}/complete`);
	expect(refused.status()).toBe(422);
	expect(await refused.json()).toMatchObject({ reason: 'not_jpeg' });

	// Declared dimensions must match the file.
	const liar = await sendAll(api, albumId, photo, small, { width: 999 });
	const wrongSize = await api.post(`/albums/${albumId}/uploads/${liar.photoId}/complete`);
	expect(await wrongSize.json()).toMatchObject({ reason: 'wrong_dimensions' });

	expect(await photoRows(albumId)).toEqual([]);
});

test('an interrupted multipart upload resumes with the parts already sent', async ({
	page,
	request
}) => {
	const api = client(request, await apiToken((await createAccount()).email));
	const albumId = await newAlbum(api);
	const small = await makePhoto(page, 'small.jpg', { width: 400, height: 267, gps: false });
	const big = await makePhoto(page, 'IMG_BIG.jpg', { gps: false, padTo: 17 * 1024 * 1024 });

	const first = (await (
		await api.post(`/albums/${albumId}/uploads`, startBody(big, small))
	).json()) as {
		upload: Instructions & { original: { partBytes: number } };
	};
	const { parts } = (await (
		await api.post(`/albums/${albumId}/uploads/${first.upload.photoId}/parts`, { partNumbers: [1] })
	).json()) as { parts: { url: string }[] };
	await sendTo(parts[0].url, big.buffer.subarray(0, first.upload.original.partBytes));

	const pending = (await (await api.get(`/albums/${albumId}/uploads`)).json()) as {
		uploads: { photoId: string; fingerprint: string }[];
	};
	expect(pending.uploads.map((u) => u.photoId)).toEqual([first.upload.photoId]);

	// Starting the same file again picks the upload back up.
	const again = await sendAll(api, albumId, big, small);
	expect(again).toMatchObject({ photoId: first.upload.photoId, resumed: true });
	expect(again.original).toMatchObject({ uploadedParts: [1] });
	expect((await api.post(`/albums/${albumId}/uploads/${again.photoId}/complete`)).status()).toBe(
		200
	);
	expect((await photoRows(albumId)).map((r) => r.upload_status)).toEqual(['ready']);
});

test('cancel removes the upload and its files; delete and cover work on photos', async ({
	page,
	request
}) => {
	const api = client(request, await apiToken((await createAccount()).email));
	const albumId = await newAlbum(api);
	const small = await makePhoto(page, 'small.jpg', { width: 400, height: 267, gps: false });
	const photos = [];
	for (const name of ['A.jpg', 'B.jpg', 'C.jpg']) {
		const p = await makePhoto(page, name, { gps: false });
		const u = await sendAll(api, albumId, p, small);
		await api.post(`/albums/${albumId}/uploads/${u.photoId}/complete`);
		photos.push(u.photoId);
	}
	const cancelled = await sendAll(
		api,
		albumId,
		await makePhoto(page, 'D.jpg', { gps: false }),
		small
	);
	const [, , , dRow] = await photoRows(albumId);
	expect((await api.delete(`/albums/${albumId}/uploads/${cancelled.photoId}`)).status()).toBe(204);
	await expect.poll(() => storage.describe(dRow.original_key)).toBeNull(); // deleted by the queue, moments later

	expect((await api.put(`/albums/${albumId}/cover`, { photoId: photos[1] })).status()).toBe(200);
	const rows = await photoRows(albumId);
	expect(
		(
			await api.post(`/albums/${albumId}/photos/delete`, { photoIds: [photos[1], photos[2]] })
		).status()
	).toBe(204);
	for (const key of [rows[1].original_key, rows[1].preview_key, rows[2].thumb_key]) {
		await expect.poll(() => storage.describe(key)).toBeNull(); // deleted by the queue, moments later
	}
	const album = (await (await api.get(`/albums/${albumId}`)).json()) as {
		album: { coverPhotoId: string };
	};
	expect(album.album.coverPhotoId).toBe(photos[0]); // the deleted cover was replaced
});

test("another photographer gets 404 for every upload and photo URL of A's", async ({
	page,
	request
}) => {
	const a = client(request, await apiToken((await createAccount('A Studio')).email));
	const b = client(request, await apiToken((await createAccount('B Studio')).email));
	const albumId = await newAlbum(a);
	const bAlbumId = await newAlbum(b, 'B album');
	const small = await makePhoto(page, 'small.jpg', { width: 400, height: 267, gps: false });
	const done = await sendAll(a, albumId, await makePhoto(page, 'A1.jpg', { gps: false }), small);
	await a.post(`/albums/${albumId}/uploads/${done.photoId}/complete`);
	const big = await makePhoto(page, 'A2.jpg', { gps: false, padTo: 17 * 1024 * 1024 });
	const open = (
		(await (await a.post(`/albums/${albumId}/uploads`, startBody(big, small))).json()) as {
			upload: Instructions;
		}
	).upload;
	const before = await photoRows(albumId);

	const attempts = [
		b.get(`/albums/${albumId}/uploads`),
		b.post(`/albums/${albumId}/uploads`, startBody(big, small)),
		b.post(`/albums/${albumId}/uploads/${open.photoId}/parts`, { partNumbers: [1] }),
		b.post(`/albums/${bAlbumId}/uploads/${open.photoId}/parts`, { partNumbers: [1] }),
		b.post(`/albums/${albumId}/uploads/${open.photoId}/complete`),
		b.post(`/albums/${bAlbumId}/uploads/${open.photoId}/complete`),
		b.delete(`/albums/${albumId}/uploads/${open.photoId}`),
		b.delete(`/albums/${bAlbumId}/uploads/${open.photoId}`),
		b.get(`/albums/${albumId}/photos`),
		b.post(`/albums/${albumId}/photos/delete`, { photoIds: [done.photoId] }),
		b.post(`/albums/${bAlbumId}/photos/delete`, { photoIds: [done.photoId] }),
		b.put(`/albums/${albumId}/cover`, { photoId: done.photoId }),
		b.put(`/albums/${bAlbumId}/cover`, { photoId: done.photoId })
	];
	for (const res of await Promise.all(attempts)) {
		expect(res.status(), res.url()).toBe(404);
	}
	// A's own upload under the wrong album in the URL is not found either.
	expect((await a.post(`/albums/${bAlbumId}/uploads/${open.photoId}/complete`)).status()).toBe(404);
	expect(await photoRows(albumId)).toEqual(before);
	expect(await photoRows(bAlbumId)).toEqual([]);
});

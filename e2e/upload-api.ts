import { expect, type APIRequestContext } from '@playwright/test';
import type { TestPhoto } from './photos.ts';
import { makePhoto } from './photos.ts';
import type { Page } from '@playwright/test';

// The upload API as a native app uses it, for tests that need photos in an album.

export type Instructions = {
	photoId: string;
	resumed: boolean;
	preview: { url: string; contentType: string };
	thumb: { url: string; contentType: string };
	original:
		| { url: string; contentType: string; multipart?: undefined }
		| { multipart: true; partBytes: number; partCount: number; uploadedParts: number[] };
};

export function client(request: APIRequestContext, token: string) {
	const headers = { authorization: `Bearer ${token}` };
	return {
		get: (path: string) => request.get(`/api/v1${path}`, { headers }),
		post: (path: string, data?: object) =>
			request.post(`/api/v1${path}`, { headers, data: data ?? {} }),
		put: (path: string, data: object) => request.put(`/api/v1${path}`, { headers, data }),
		patch: (path: string, data: object) => request.patch(`/api/v1${path}`, { headers, data }),
		delete: (path: string, data?: object) => request.delete(`/api/v1${path}`, { headers, data })
	};
}
export type Client = ReturnType<typeof client>;

export const sendTo = async (url: string, body: Buffer, contentType?: string) => {
	const res = await fetch(url, {
		method: 'PUT',
		body: new Uint8Array(body),
		headers: contentType ? { 'content-type': contentType } : {}
	});
	expect(res.status, url).toBe(200);
};

/** A small stand-in preview and thumbnail (any real JPEG will do for the checks). */
export const startBody = (photo: TestPhoto, small: TestPhoto, extra: object = {}) => ({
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

export async function sendAll(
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

export async function newAlbum(api: Client, title = 'Uploads') {
	const res = await api.post('/albums', { title });
	return ((await res.json()) as { album: { id: string } }).album.id;
}

/** Uploads small real photos into an album through the API and completes them. */
export async function uploadPhotos(
	page: Page,
	api: Client,
	albumId: string,
	names: string[],
	extra: object = {}
) {
	const small = await makePhoto(page, 'small.jpg', { width: 400, height: 267, gps: false });
	const ids: string[] = [];
	for (const [i, name] of names.entries()) {
		const photo = await makePhoto(page, name, { gps: false, hue: (i * 47) % 360 });
		const upload = await sendAll(api, albumId, photo, small, extra);
		expect((await api.post(`/albums/${albumId}/uploads/${upload.photoId}/complete`)).status()).toBe(
			200
		);
		ids.push(upload.photoId);
	}
	return ids;
}

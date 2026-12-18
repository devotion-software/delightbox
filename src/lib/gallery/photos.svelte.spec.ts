import { describe, expect, it, vi } from 'vitest';
import {
	GalleryPhotos,
	REFRESH_AHEAD_MS,
	WAITING_REFRESH_MS,
	type ClientPhoto
} from './photos.svelte.ts';

const photo = (id: string, v: string): ClientPhoto => ({
	id,
	folderId: null,
	filename: `${id}.jpg`,
	width: 3,
	height: 2,
	bytes: 1000,
	waiting: false,
	hasPreview: true,
	downloadable: true,
	printable: true,
	thumbUrl: `https://s/${id}/thumb?v=${v}`,
	previewUrl: `https://s/${id}/preview?v=${v}`
});

function pages(v: string, expiresAt: string) {
	return vi.fn((url: string) => {
		const second = url.includes('cursor=');
		const body = second
			? { photos: [photo('c', v)], nextCursor: null, linksExpireAt: expiresAt }
			: { photos: [photo('a', v), photo('b', v)], nextCursor: '2', linksExpireAt: expiresAt };
		return Promise.resolve(Response.json(body));
	});
}

describe('GalleryPhotos', () => {
	it('fetches every page again and swaps in the new links', async () => {
		const fetch = pages('2', '2026-12-15T13:00:00Z');
		const store = new GalleryPhotos(
			'abcd1234',
			{
				photos: [photo('a', '1'), photo('b', '1'), photo('c', '1')],
				linksExpireAt: '2026-12-15T12:00:00Z'
			},
			{ fetch: fetch as unknown as typeof globalThis.fetch }
		);
		await Promise.all([store.refresh(), store.refresh()]);
		expect(fetch.mock.calls.map((c) => c[0])).toEqual([
			'/api/v1/galleries/abcd1234/photos',
			'/api/v1/galleries/abcd1234/photos?cursor=2'
		]);
		expect(store.photos.map((p) => p.thumbUrl)).toEqual(
			['a', 'b', 'c'].map((id) => `https://s/${id}/thumb?v=2`)
		);
		expect(store.expiresAt).toBe(Date.parse('2026-12-15T13:00:00Z'));
	});

	it('is stale ten minutes before expiry', () => {
		const expires = Date.parse('2026-12-15T12:00:00Z');
		let now = expires - REFRESH_AHEAD_MS - 1;
		const store = new GalleryPhotos(
			'abcd1234',
			{ photos: [], linksExpireAt: new Date(expires) },
			{ now: () => now }
		);
		expect(store.stale).toBe(false);
		now += 1;
		expect(store.stale).toBe(true);
	});

	it('checks every 20 seconds while watermarked copies are being made', async () => {
		vi.useFakeTimers({ now: Date.parse('2026-12-15T10:00:00Z') });
		try {
			const fetch = pages('2', '2026-12-15T12:00:00Z');
			const store = new GalleryPhotos(
				'abcd1234',
				{
					photos: [{ ...photo('a', '1'), waiting: true }],
					linksExpireAt: '2026-12-15T12:00:00Z'
				},
				{ fetch: fetch as unknown as typeof globalThis.fetch }
			);
			expect(store.waiting).toBe(1);
			const stop = store.start();
			await vi.advanceTimersByTimeAsync(WAITING_REFRESH_MS - 1);
			expect(fetch).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(1);
			await vi.waitFor(() => expect(store.photos).toHaveLength(3)); // both pages fetched
			expect(fetch).toHaveBeenCalledTimes(2);
			// Nothing waits now: the next fetch is when the links near expiry.
			expect(store.waiting).toBe(0);
			await vi.advanceTimersByTimeAsync(10 * WAITING_REFRESH_MS);
			expect(fetch).toHaveBeenCalledTimes(2);
			stop();
		} finally {
			vi.useRealTimers();
		}
	});

	it('refetches after an image fails, but not again straight away', async () => {
		let now = 1_000_000;
		const fetch = pages('2', '2026-12-15T13:00:00Z');
		const store = new GalleryPhotos(
			'abcd1234',
			{ photos: [photo('a', '1')], linksExpireAt: '2026-12-15T12:00:00Z' },
			{ fetch: fetch as unknown as typeof globalThis.fetch, now: () => now }
		);
		store.imageFailed();
		await store.refresh();
		const calls = fetch.mock.calls.length;
		now += 5_000;
		store.imageFailed();
		expect(fetch.mock.calls.length).toBe(calls);
		now += 30_000;
		store.imageFailed();
		await store.refresh();
		expect(fetch.mock.calls.length).toBeGreaterThan(calls);
	});
});

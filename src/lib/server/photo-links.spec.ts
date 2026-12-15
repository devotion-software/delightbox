import { describe, expect, it, vi } from 'vitest';
import { galleryAccess, type AccessDeps, type Gallery } from './gallery-access.ts';
import { copiesFor, createPhotoLinks, inAlbumOrder } from './photo-links.ts';
import { createStorage, viewLinkWindow } from './storage/create.ts';

// Signing happens locally, so a storage client with made-up credentials is enough here.
const storage = createStorage({
	endpoint: 'https://account.r2.example',
	region: 'auto',
	accessKeyId: 'test-key',
	secretAccessKey: 'test-secret',
	bucket: 'photos',
	backupBucket: 'backup'
});

const photo = {
	id: 'p1',
	thumbKey: 'ph/al/p1/thumb.jpg',
	previewKey: 'ph/al/p1/preview.jpg',
	originalKey: 'ph/al/p1/original.jpg'
};

describe('viewing links', () => {
	it('share one signing time per hour and last two hours', () => {
		const w = viewLinkWindow(new Date('2026-12-15T10:42:13Z'));
		expect(w.signedAt.toISOString()).toBe('2026-12-15T10:00:00.000Z');
		expect(w.expiresAt.toISOString()).toBe('2026-12-15T12:00:00.000Z');
	});

	it('give the same URL within the hour and a new one after it', async () => {
		const at = (iso: string) => storage.viewLink(photo.thumbKey, new Date(iso));
		const a = await at('2026-12-15T10:01:00Z');
		expect(await at('2026-12-15T10:59:59Z')).toBe(a);
		expect(await at('2026-12-15T11:00:00Z')).not.toBe(a);
		const url = new URL(a);
		expect(url.searchParams.get('X-Amz-Date')).toBe('20261215T100000Z');
		expect(url.searchParams.get('X-Amz-Expires')).toBe('7200');
	});
});

describe('which copies a viewer gets', () => {
	it('never gives anyone the original', async () => {
		for (const kind of ['owner', 'client'] as const) {
			expect(Object.values(copiesFor({ kind }, photo))).not.toContain(photo.originalKey);
		}
		const links = createPhotoLinks(storage, () => new Date('2026-12-15T10:30:00Z'));
		const result = await links.links({ kind: 'client' }, [photo]);
		expect(JSON.stringify({ ...result.photos[0], photo: undefined })).not.toContain('original');
		expect(result.photos[0].thumbUrl).toContain('/thumb.jpg?');
		expect(result.photos[0].previewUrl).toContain('/preview.jpg?');
		expect(result.expiresAt.toISOString()).toBe('2026-12-15T12:00:00.000Z');
	});
});

describe('album order for clients', () => {
	it('puts photos without a folder first, then folders in order, each by position', () => {
		const p = (id: string, folderId: string | null, position: number) => ({
			id,
			folderId,
			position
		});
		const ordered = inAlbumOrder(
			[p('c', 'f2', 0), p('a', null, 1), p('d', 'f1', 1), p('b', null, 0), p('e', 'f1', 0)],
			['f1', 'f2']
		);
		expect(ordered.map((x) => x.id)).toEqual(['b', 'a', 'e', 'd', 'c']);
	});
});

describe('gallery access', () => {
	const gallery = { accessMode: 'share_link' } as Gallery;
	const deps = (found: Gallery | null, over: string[] = []) => {
		const limit = vi.fn<AccessDeps['limit']>((name) =>
			Promise.resolve(
				over.includes(name) ? { allowed: false, retryAfterSeconds: 60 } : { allowed: true }
			)
		);
		return { findGalleryByKey: () => Promise.resolve(found), limit };
	};

	it('opens a share-link gallery and counts only the visit', async () => {
		const d = deps(gallery);
		expect(await galleryAccess(d, 'abcd1234', '1.2.3.4')).toEqual({ status: 'open', gallery });
		expect(d.limit.mock.calls).toEqual([['galleryView', '1.2.3.4']]);
	});

	it('counts a miss as a guess, and refuses once there are too many', async () => {
		const d = deps(null);
		expect(await galleryAccess(d, 'abcd1234', 'ip')).toEqual({ status: 'missing' });
		expect(d.limit.mock.calls.map((c) => c[0])).toEqual(['galleryView', 'galleryKeyGuess']);
		expect(await galleryAccess(deps(null, ['galleryKeyGuess']), 'abcd1234', 'ip')).toEqual({
			status: 'limited',
			retryAfterSeconds: 60
		});
	});

	it('says a protected gallery is locked, without its details', async () => {
		const pin = { ...gallery, accessMode: 'pin' } as Gallery;
		expect(await galleryAccess(deps(pin), 'abcd1234', 'ip')).toEqual({
			status: 'locked',
			mode: 'pin'
		});
	});

	it('stops heavy browsing before looking anything up', async () => {
		const d = deps(gallery, ['galleryView']);
		const find = vi.spyOn(d, 'findGalleryByKey');
		expect((await galleryAccess(d, 'abcd1234', 'ip')).status).toBe('limited');
		expect(find).not.toHaveBeenCalled();
	});
});

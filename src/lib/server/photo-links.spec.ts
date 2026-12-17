import { describe, expect, it, vi } from 'vitest';
import { galleryAccess, type AccessDeps, type Gallery, type Visitor } from './gallery-access.ts';
import { sha256 } from './secrets.ts';
import { copiesFor, createPhotoLinks, inAlbumOrder, PENDING_IMAGE } from './photo-links.ts';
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
	originalKey: 'ph/al/p1/original.jpg',
	hasPreview: true,
	watermarkVersion: null as string | null,
	watermarkPreviewKey: null as string | null,
	watermarkThumbKey: null as string | null
};
const marked = {
	...photo,
	watermarkVersion: 'v2v2v2v2v2v2',
	watermarkPreviewKey: 'ph/al/p1/wm-v2v2v2v2v2v2-preview.jpg',
	watermarkThumbKey: 'ph/al/p1/wm-v2v2v2v2v2v2-thumb.jpg'
};
const clean = { thumb: photo.thumbKey, preview: photo.previewKey };
const watermarked = { thumb: marked.watermarkThumbKey, preview: marked.watermarkPreviewKey };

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
		for (const viewer of [
			{ kind: 'owner' },
			{ kind: 'client', watermarkVersion: null },
			{ kind: 'preview', watermarkVersion: null }
		] as const) {
			expect(Object.values(copiesFor(viewer, photo)!)).not.toContain(photo.originalKey);
		}
		const links = createPhotoLinks(storage, () => new Date('2026-12-15T10:30:00Z'));
		const result = await links.links({ kind: 'client', watermarkVersion: null }, [photo]);
		expect(JSON.stringify({ ...result.photos[0], photo: undefined })).not.toContain('original');
		expect(result.photos[0].thumbUrl).toContain('/thumb.jpg?');
		expect(result.photos[0].previewUrl).toContain('/preview.jpg?');
		expect(result.expiresAt.toISOString()).toBe('2026-12-15T12:00:00.000Z');
	});

	it('gives a file without a preview no links at all, for any viewer', async () => {
		const file = { ...photo, id: 'p2', hasPreview: false };
		const links = createPhotoLinks(storage, () => new Date('2026-12-15T10:30:00Z'));
		for (const viewer of [
			{ kind: 'owner' },
			{ kind: 'client', watermarkVersion: null },
			{ kind: 'client', watermarkVersion: 'v2v2v2v2v2v2' },
			{ kind: 'preview', watermarkVersion: null }
		] as const) {
			const [p] = (await links.links(viewer, [file])).photos;
			expect([p.thumbUrl, p.previewUrl, p.waiting]).toEqual([null, null, false]);
		}
	});

	it('still links the copies of photos beside files without previews', async () => {
		const links = createPhotoLinks(storage, () => new Date('2026-12-15T10:30:00Z'));
		const result = await links.links({ kind: 'client', watermarkVersion: null }, [photo]);
		expect(result.photos[0].thumbUrl).toContain('/thumb.jpg?');
		expect(result.photos[0].previewUrl).toContain('/preview.jpg?');
		expect(result.expiresAt.toISOString()).toBe('2026-12-15T12:00:00.000Z');
	});
});

describe('watermarked albums (rule 3)', () => {
	const client = (watermarkVersion: string | null) =>
		({ kind: 'client', watermarkVersion }) as const;

	it('give clients the copies made with the current watermark, and never a clean one', () => {
		expect(copiesFor(client('v2v2v2v2v2v2'), marked)).toEqual(watermarked);
		// Not made yet, or made with an older version: wait.
		expect(copiesFor(client('v2v2v2v2v2v2'), photo)).toBeNull();
		expect(copiesFor(client('v3v3v3v3v3v3'), marked)).toBeNull();
		// No watermark: the clean copies.
		expect(copiesFor(client(null), marked)).toEqual(clean);
	});

	it('show the owner clean copies, and the preview whichever is ready', () => {
		expect(copiesFor({ kind: 'owner' }, marked)).toEqual(clean);
		const preview = (v: string) => ({ kind: 'preview', watermarkVersion: v }) as const;
		expect(copiesFor(preview('v2v2v2v2v2v2'), marked)).toEqual(watermarked);
		expect(copiesFor(preview('v3v3v3v3v3v3'), marked)).toEqual(clean);
	});

	it('link a waiting photo to the placeholder, not to storage', async () => {
		const links = createPhotoLinks(storage, () => new Date('2026-12-15T10:30:00Z'));
		const result = await links.links(client('v3v3v3v3v3v3'), [photo, marked]);
		expect(result.photos.map((p) => [p.thumbUrl, p.previewUrl, p.waiting])).toEqual([
			[PENDING_IMAGE, PENDING_IMAGE, true],
			[PENDING_IMAGE, PENDING_IMAGE, true]
		]);
		const ready = await links.links(client('v2v2v2v2v2v2'), [marked]);
		expect(ready.photos[0].thumbUrl).toContain('/wm-v2v2v2v2v2v2-thumb.jpg?');
		expect(ready.photos[0].previewUrl).toContain('/wm-v2v2v2v2v2v2-preview.jpg?');
		expect(JSON.stringify(ready.photos[0].thumbUrl! + ready.photos[0].previewUrl!)).not.toMatch(
			/\/(thumb|preview)\.jpg/
		);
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
	const gallery = {
		accessMode: 'share_link',
		albumId: 'album',
		photographerId: 'owner',
		accessVersion: 3
	} as Gallery;
	const pin = { ...gallery, accessMode: 'pin' } as Gallery;
	const visitor = (over: Partial<Visitor> = {}): Visitor => ({
		ip: '1.2.3.4',
		photographerId: null,
		sessionToken: undefined,
		...over
	});
	const deps = (
		found: Gallery | null,
		over: string[] = [],
		sessionFor?: string,
		email: string | null = null
	) => {
		const limit = vi.fn<AccessDeps['limit']>((name) =>
			Promise.resolve(
				over.includes(name) ? { allowed: false, retryAfterSeconds: 60 } : { allowed: true }
			)
		);
		const findSession = vi.fn<AccessDeps['findSession']>((albumId, hash, version) =>
			Promise.resolve(
				sessionFor && albumId === 'album' && hash === sha256(sessionFor) && version === 3
					? { id: 's', via: 'pin' as const, email }
					: null
			)
		);
		return { findGalleryByKey: () => Promise.resolve(found), limit, findSession };
	};

	it('opens a share-link gallery and counts only the visit', async () => {
		const d = deps(gallery);
		expect(await galleryAccess(d, 'abcd1234', visitor())).toEqual({
			status: 'open',
			gallery,
			email: null
		});
		expect(d.limit.mock.calls).toEqual([['galleryView', '1.2.3.4']]);
	});

	it('counts a miss as a guess, and refuses once there are too many', async () => {
		const d = deps(null);
		expect(await galleryAccess(d, 'abcd1234', visitor())).toEqual({ status: 'missing' });
		expect(d.limit.mock.calls.map((c) => c[0])).toEqual(['galleryView', 'galleryKeyGuess']);
		expect(await galleryAccess(deps(null, ['galleryKeyGuess']), 'abcd1234', visitor())).toEqual({
			status: 'limited',
			retryAfterSeconds: 60
		});
	});

	it('locks a protected gallery for a visitor without a session', async () => {
		const d = deps(pin);
		expect(await galleryAccess(d, 'abcd1234', visitor())).toMatchObject({
			status: 'locked',
			mode: 'pin'
		});
		expect(d.findSession).not.toHaveBeenCalled();
	});

	it('opens it with a session for this album and its current access version', async () => {
		const d = deps(pin, [], 'token');
		expect((await galleryAccess(d, 'abcd1234', visitor({ sessionToken: 'token' }))).status).toBe(
			'open'
		);
		expect((await galleryAccess(d, 'abcd1234', visitor({ sessionToken: 'other' }))).status).toBe(
			'locked'
		);
		const changed = deps({ ...pin, accessVersion: 4 }, [], 'token');
		expect(
			(await galleryAccess(changed, 'abcd1234', visitor({ sessionToken: 'token' }))).status
		).toBe('locked');
	});

	it("passes on an invited client's confirmed email (favourites follow it)", async () => {
		const d = deps({ ...pin, accessMode: 'invite_emails' }, [], 'token', 'ann@example.com');
		expect(await galleryAccess(d, 'abcd1234', visitor({ sessionToken: 'token' }))).toMatchObject({
			status: 'open',
			email: 'ann@example.com'
		});
	});

	it('opens it for the photographer who owns it, and no other', async () => {
		expect(
			(await galleryAccess(deps(pin), 'abcd1234', visitor({ photographerId: 'owner' }))).status
		).toBe('open');
		expect(
			(await galleryAccess(deps(pin), 'abcd1234', visitor({ photographerId: 'someone' }))).status
		).toBe('locked');
	});

	it('stops heavy browsing before looking anything up', async () => {
		const d = deps(gallery, ['galleryView']);
		const find = vi.spyOn(d, 'findGalleryByKey');
		expect((await galleryAccess(d, 'abcd1234', visitor())).status).toBe('limited');
		expect(find).not.toHaveBeenCalled();
	});
});

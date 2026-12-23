import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { startingDesign } from '../../design/starting-points.ts';
import { defaultPortfolio } from '../../portfolio/schema.ts';
import { ConflictError, InvalidInputError, NotFoundError } from './errors.ts';
import { album, photographer } from './schema.ts';
import { makeAccount, testDataLayer } from './test-fixtures.ts';

// Public portfolio, step 1 (owner, 18 Dec 2026): settings and listed albums. Tenancy:
// isolation.db.test.ts. The public page's own checks come in step 2.

const env = testDataLayer();
afterAll(() => env.pool.end());

describe('portfolio settings', () => {
	it('starts off, with the default settings', async () => {
		const { id } = await env.data.createPhotographer({ businessName: 'Portfolio Fresh' });
		expect(await env.data.forPhotographer(id).portfolio.get()).toEqual({
			enabled: false,
			settings: defaultPortfolio(),
			albumIds: []
		});
	});

	it('saves checked settings and refuses bad ones', async () => {
		const a = await makeAccount(env, 'Portfolio Settings');
		const settings = {
			...defaultPortfolio('studio'),
			intro: 'Weddings and portraits on the Devon coast.',
			contact: { ...defaultPortfolio().contact, instagram: 'harbour.light' },
			indexable: true
		};
		await a.me.portfolio.update({ settings });
		expect((await a.me.portfolio.get()).settings).toEqual(settings);
		await expect(a.me.portfolio.update({ settings: { ...settings, columns: 9 } })).rejects.toThrow(
			InvalidInputError
		);
		await expect(
			a.me.portfolio.update({ settings, startFrom: { startingPoint: 'cinematic' } })
		).rejects.toThrow(InvalidInputError);
		expect((await a.me.portfolio.get()).settings).toEqual(settings);
	});

	it('starting from a preset or starting point changes only the look', async () => {
		const a = await makeAccount(env, 'Portfolio Look');
		await a.me.portfolio.update({
			settings: { ...defaultPortfolio(), intro: 'Hello', coverShape: 'portrait' }
		});
		const { settings } = await a.me.portfolio.update({ startFrom: { presetId: a.presetId } });
		const dark = startingDesign('cinematic');
		expect(settings.colors).toEqual(dark.colors);
		expect(settings.fonts).toEqual(dark.fonts);
		expect(settings).toMatchObject({ intro: 'Hello', coverShape: 'portrait' });
		await expect(a.me.portfolio.update({ startFrom: { presetId: 'nope' } })).rejects.toThrow(
			NotFoundError
		);
	});
});

describe('portfolio albums', () => {
	it('lists exactly the albums given, in order; drafts may be listed', async () => {
		const a = await makeAccount(env, 'Portfolio Order');
		await a.me.portfolio.setAlbums([a.secondAlbumId, a.albumId]);
		expect((await a.me.portfolio.get()).albumIds).toEqual([a.secondAlbumId, a.albumId]);
		await a.me.portfolio.setAlbums([a.albumId]);
		expect((await a.me.portfolio.get()).albumIds).toEqual([a.albumId]);
		expect(await a.me.portfolio.isListed(a.secondAlbumId)).toBe(false);
		await expect(a.me.portfolio.setAlbums([a.albumId, a.albumId])).rejects.toThrow(
			InvalidInputError
		);
		await expect(a.me.portfolio.setAlbums([a.deletedAlbumId])).rejects.toThrow(NotFoundError);
	});

	it('an album switch adds to the end and takes off', async () => {
		const a = await makeAccount(env, 'Portfolio Switch');
		await a.me.portfolio.setListed(a.secondAlbumId, true);
		await a.me.portfolio.setListed(a.secondAlbumId, true);
		expect((await a.me.portfolio.get()).albumIds).toEqual([a.albumId, a.secondAlbumId]);
		await a.me.portfolio.setListed(a.albumId, false);
		expect((await a.me.portfolio.get()).albumIds).toEqual([a.secondAlbumId]);
		expect(await a.me.portfolio.isListed(a.secondAlbumId)).toBe(true);
	});

	it('invite-only albums cannot be listed, and turning one invite-only takes it off', async () => {
		const a = await makeAccount(env, 'Portfolio Invite');
		await a.me.access.set(a.secondAlbumId, { mode: 'invite_link' });
		await expect(a.me.portfolio.setListed(a.secondAlbumId, true)).rejects.toThrow(ConflictError);
		await expect(a.me.portfolio.setAlbums([a.albumId, a.secondAlbumId])).rejects.toThrow(
			/Invite-only/
		);

		await a.me.access.set(a.albumId, { mode: 'invite_emails' });
		expect((await a.me.portfolio.get()).albumIds).toEqual([]);
		// Back to a share link: it stays off until listed again.
		await a.me.access.set(a.albumId, { mode: 'share_link' });
		expect((await a.me.portfolio.get()).albumIds).toEqual([]);
	});

	it('PIN and password albums can be listed', async () => {
		const a = await makeAccount(env, 'Portfolio Locked');
		await a.me.access.set(a.secondAlbumId, { mode: 'pin' });
		await a.me.portfolio.setListed(a.secondAlbumId, true);
		expect(await a.me.portfolio.isListed(a.secondAlbumId)).toBe(true);
	});

	it('a deleted album keeps its place for a restore', async () => {
		const a = await makeAccount(env, 'Portfolio Restore');
		await a.me.portfolio.setAlbums([a.albumId, a.secondAlbumId]);
		await a.me.albums.delete(a.albumId);
		expect((await a.me.portfolio.get()).albumIds).toEqual([a.secondAlbumId]);
		// Reordering the live ones keeps the deleted one, after them.
		await a.me.portfolio.setAlbums([a.secondAlbumId]);
		await a.me.albums.restore(a.albumId);
		expect((await a.me.portfolio.get()).albumIds).toEqual([a.secondAlbumId, a.albumId]);
	});

	it('a taken-down album cannot be listed', async () => {
		const a = await makeAccount(env, 'Portfolio Takedown');
		await env.db
			.update(album)
			.set({ takenDownAt: new Date() })
			.where(eq(album.id, a.secondAlbumId));
		await expect(a.me.portfolio.setListed(a.secondAlbumId, true)).rejects.toThrow(/taken down/);
	});
});

describe('the public portfolio (step 2)', () => {
	const slugOf = async (id: string) =>
		(
			await env.db
				.select({ slug: photographer.slug })
				.from(photographer)
				.where(eq(photographer.id, id))
		)[0].slug;

	it('off: nobody sees it but its owner', async () => {
		const a = await makeAccount(env, 'Public Off');
		const slug = await slugOf(a.id);
		await a.me.portfolio.update({ enabled: false });
		expect(await env.data.findPortfolio(slug, null)).toBeNull();
		const other = await makeAccount(env, 'Public Other');
		expect(await env.data.findPortfolio(slug, other.id)).toBeNull();
		const own = await env.data.findPortfolio(slug, a.id);
		expect(own).toMatchObject({ isOwner: true, studio: { enabled: false } });
		expect(await env.data.findPortfolio('no-such-studio', null)).toBeNull();
		expect(await env.data.findPortfolio('../etc', null)).toBeNull();
	});

	it('shows listed, published, live albums that open by their address, in order', async () => {
		const a = await makeAccount(env, 'Public Shown');
		const slug = await slugOf(a.id);
		const extra = await a.me.albums.create({ title: 'Extra' });
		// Published without photos: no cover.
		await env.db.update(album).set({ status: 'published' }).where(eq(album.id, extra.id));
		await a.me.portfolio.setAlbums([extra.id, a.albumId, a.secondAlbumId]);

		const ids = async () => (await env.data.findPortfolio(slug, null))!.albums.map((x) => x.id);
		// The second album is a draft.
		expect(await ids()).toEqual([extra.id, a.albumId]);
		const [first, main] = (await env.data.findPortfolio(slug, null))!.albums;
		expect(first.cover).toBeNull();
		expect(main.cover).not.toBeNull();
		expect(main).not.toHaveProperty('pinHash');

		await env.db
			.update(album)
			.set({ expiresAt: new Date(env.clock.now.getTime() - 1000) }) // the data layer's clock, which stands still
			.where(eq(album.id, extra.id));
		expect(await ids()).toEqual([a.albumId]);
		await env.db
			.update(album)
			.set({ expiresAt: null, takenDownAt: new Date() })
			.where(eq(album.id, extra.id));
		expect(await ids()).toEqual([a.albumId]);
		// Turned invite-only behind the data layer's back: still never shown.
		await env.db.update(album).set({ accessMode: 'invite_link' }).where(eq(album.id, a.albumId));
		expect(await ids()).toEqual([]);
	});

	it("never shows another photographer's albums, and a suspended studio shows nothing", async () => {
		const a = await makeAccount(env, 'Public Mine');
		const b = await makeAccount(env, 'Public Theirs');
		const found = (await env.data.findPortfolio(await slugOf(a.id), null))!;
		expect(found.albums.map((x) => x.id)).toEqual([a.albumId]);
		expect(found.albums.map((x) => x.id)).not.toContain(b.albumId);

		await env.db
			.update(photographer)
			.set({ suspendedAt: new Date() })
			.where(eq(photographer.id, a.id));
		expect(await env.data.findPortfolio(await slugOf(a.id), a.id)).toBeNull();
	});

	it('categories only when switched on, and only those with shown albums', async () => {
		const a = await makeAccount(env, 'Public Categories');
		const slug = await slugOf(a.id);
		const empty = await a.me.categories.create('Empty');
		const drafts = await a.me.categories.create('Drafts');
		await a.me.categories.setForAlbum(a.secondAlbumId, [drafts.id]);
		await a.me.portfolio.setAlbums([a.albumId, a.secondAlbumId]);
		expect((await env.data.findPortfolio(slug, null))!.categories).toEqual([]);

		const { settings } = await a.me.portfolio.get();
		await a.me.portfolio.update({ settings: { ...settings, showCategories: true } });
		const shown = (await env.data.findPortfolio(slug, null))!.categories;
		expect(shown).toEqual([{ id: a.categoryId, name: 'Weddings', albumIds: [a.albumId] }]);
		expect(shown.map((c) => c.id)).not.toContain(empty.id);
	});

	it("a watermarked album's cover comes with its watermark version", async () => {
		const a = await makeAccount(env, 'Public Watermark');
		await a.me.albums.update(a.albumId, { watermarkId: a.watermarkId });
		const [shown] = (await env.data.findPortfolio(await slugOf(a.id), null))!.albums;
		expect(shown.watermarkVersion).toMatch(/^[0-9a-z]{12}$/);
	});
});

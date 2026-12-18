import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConflictError, InvalidInputError } from './errors.ts';
import { DEFAULT_EMAIL_SUBJECT } from './photographer.ts';
import { albumRemoves } from '../../metadata/kinds.ts';
import { album, emailOutbox, photographer, storageDeletion } from './schema.ts';
import { makeAccount, testDataLayer } from './test-fixtures.ts';

// Branding and gallery emails (step 14).

const env = testDataLayer();
afterAll(() => env.pool.end());

let a: Awaited<ReturnType<typeof makeAccount>>;
let b: Awaited<ReturnType<typeof makeAccount>>;
beforeAll(async () => {
	a = await makeAccount(env, 'Brand Studio');
	b = await makeAccount(env, 'Other Studio');
});

const logoKey = (id: string, n: string) => `${id}/brand/logo-${n.repeat(16)}.webp`;
const queued = async (key: string) =>
	(await env.db.select().from(storageDeletion).where(eq(storageDeletion.objectKey, key))).length;

describe('studio details', () => {
	it('changes the address, lower-cased, refusing reserved, malformed and taken ones', async () => {
		const p = a.me.photographer;
		await p.update({ slug: 'North-Light-Photos' });
		expect((await p.get()).slug).toBe('north-light-photos');
		for (const slug of [
			'api',
			'brand',
			'i',
			'ab',
			'two--dashes',
			'-start',
			'spaces here',
			'x'.repeat(51)
		])
			await expect(p.update({ slug }), slug).rejects.toThrow(InvalidInputError);
		const other = (await b.me.photographer.get()).slug;
		await expect(p.update({ slug: other })).rejects.toThrow(ConflictError);
		expect((await p.get()).slug).toBe('north-light-photos');
	});

	it('stores brand colours lower-cased; null removes it', async () => {
		await a.me.photographer.update({ brandColour: '#AABBCC' });
		expect((await a.me.photographer.get()).brandColour).toBe('#aabbcc');
		await a.me.photographer.update({ brandColour: null });
		expect((await a.me.photographer.get()).brandColour).toBeNull();
	});
});

describe('logo', () => {
	it('replacing a logo queues the old file for deletion; removing queues the current one', async () => {
		const p = a.me.photographer;
		await p.setLogo({ key: logoKey(a.id, 'a'), width: 800, height: 400 });
		expect(await env.data.isCurrentLogo(logoKey(a.id, 'a'))).toBe(true);
		await p.setLogo({ key: logoKey(a.id, 'b'), width: 600, height: 200 });
		expect(await queued(logoKey(a.id, 'a'))).toBe(1);
		expect(await env.data.isCurrentLogo(logoKey(a.id, 'a'))).toBe(false);
		expect(await p.get()).toMatchObject({
			logoKey: logoKey(a.id, 'b'),
			logoWidth: 600,
			logoHeight: 200
		});

		await p.removeLogo();
		expect(await queued(logoKey(a.id, 'b'))).toBe(1);
		expect(await p.get()).toMatchObject({ logoKey: null, logoWidth: null, logoHeight: null });
		expect(await env.data.isCurrentLogo(logoKey(a.id, 'b'))).toBe(false);
	});

	it('refuses keys outside the brand folder and odd sizes', async () => {
		const p = a.me.photographer;
		for (const input of [
			{ key: `${a.id}/${a.albumId}/x/original.jpg`, width: 100, height: 100 },
			{ key: `${a.id}/brand/logo-${'c'.repeat(16)}.svg`, width: 100, height: 100 },
			{ key: logoKey(a.id, 'c'), width: 8, height: 100 }
		])
			await expect(p.setLogo(input)).rejects.toThrow(InvalidInputError);
	});

	it('account deletion queues the logo', async () => {
		const c = await makeAccount(env, 'Gone Studio');
		await c.me.photographer.setLogo({ key: logoKey(c.id, 'd'), width: 100, height: 100 });
		const keys = await c.me.purge.account();
		expect(keys).toContain(logoKey(c.id, 'd'));
		expect(await queued(logoKey(c.id, 'd'))).toBe(1);
	});
});

describe('gallery icon', () => {
	const iconKey = (id: string, n: string) => `${id}/brand/icon-${n.repeat(16)}.png`;

	it('is served while current; replacing or removing queues the old file', async () => {
		const p = a.me.photographer;
		await p.setIcon(iconKey(a.id, 'a'));
		expect(await env.data.isCurrentLogo(iconKey(a.id, 'a'))).toBe(true);
		await p.setIcon(iconKey(a.id, 'b'));
		expect(await queued(iconKey(a.id, 'a'))).toBe(1);
		expect(await env.data.isCurrentLogo(iconKey(a.id, 'a'))).toBe(false);
		expect((await p.get()).iconKey).toBe(iconKey(a.id, 'b'));
		await p.removeIcon();
		expect(await queued(iconKey(a.id, 'b'))).toBe(1);
		expect((await p.get()).iconKey).toBeNull();
		expect(await env.data.isCurrentLogo(iconKey(a.id, 'b'))).toBe(false);
		await p.removeIcon();
	});

	it('refuses keys that are not icon PNGs in the brand folder', async () => {
		for (const key of [
			`${a.id}/brand/icon-${'c'.repeat(16)}.svg`,
			`${a.id}/brand/logo-${'c'.repeat(16)}.png`,
			`${a.id}/${a.albumId}/x/original.png`
		])
			await expect(a.me.photographer.setIcon(key), key).rejects.toThrow(InvalidInputError);
	});

	it('account deletion queues the icon', async () => {
		const c = await makeAccount(env, 'Icon Gone Studio');
		await c.me.photographer.setIcon(iconKey(c.id, 'd'));
		expect(await c.me.purge.account()).toContain(iconKey(c.id, 'd'));
		expect(await queued(iconKey(c.id, 'd'))).toBe(1);
	});
});

describe('email wording', () => {
	it('defaults, saves, refuses blanks, and resets', async () => {
		const p = a.me.photographer;
		expect(await p.emailWording()).toMatchObject({ subject: DEFAULT_EMAIL_SUBJECT, custom: false });
		await p.setEmailWording({ subject: '  {album} is ready ', message: 'Hello\n\n{studio}' });
		expect(await p.emailWording()).toEqual({
			subject: '{album} is ready',
			message: 'Hello\n\n{studio}',
			custom: true
		});
		await expect(p.setEmailWording({ subject: ' ', message: 'x' })).rejects.toThrow(
			InvalidInputError
		);
		await p.setEmailWording(null);
		expect((await p.emailWording()).custom).toBe(false);
		const [row] = await env.db.select().from(photographer).where(eq(photographer.id, a.id));
		expect(row.emailSubject).toBeNull();
	});
});

describe('sent gallery emails', () => {
	it('lists sends with their delivery status and counts them for the daily cap', async () => {
		const since = new Date(env.clock.now.getTime() - 1000);
		const outboxId = await env.data.emailOutbox.enqueue({
			kind: 'gallery_link',
			priority: 1,
			to: 'ada@example.com',
			subject: 's',
			html: 'h',
			text: 't',
			photographerId: a.id,
			fromName: 'Brand Studio',
			replyTo: 'owner@example.com'
		});
		const [stored] = await env.db.select().from(emailOutbox).where(eq(emailOutbox.id, outboxId));
		expect(stored).toMatchObject({ fromName: 'Brand Studio', replyTo: 'owner@example.com' });

		await a.me.galleryEmails.record(a.albumId, [
			{ email: 'ada@example.com', outboxId },
			{ email: 'old@example.com', outboxId: 'gone'.padEnd(25, '0') }
		]);
		const list = await a.me.galleryEmails.list(a.albumId);
		expect(list.map((r) => [r.email, r.status]).sort()).toEqual([
			['ada@example.com', 'queued'],
			['old@example.com', 'sent']
		]);
		expect(await a.me.galleryEmails.countSince(since)).toBe(2);
		expect(await b.me.galleryEmails.countSince(since)).toBe(0);
	});
});

describe('upload metadata choices (17 Dec 2026)', () => {
	it('new albums copy the account default; albums keep their own choice', async () => {
		const c = await makeAccount(env, 'Metadata Studio');
		expect(await c.me.photographer.metadataDefault()).toEqual(['location']);
		const before = await c.me.albums.create({ title: 'Before' });
		expect(before).toMatchObject({ metadataRemove: ['location'], keepLocation: false });

		expect(await c.me.photographer.setMetadataDefault(['camera', 'location'])).toEqual([
			'location',
			'camera'
		]);
		await expect(c.me.photographer.setMetadataDefault(['location', 'location'])).rejects.toThrow(
			InvalidInputError
		);
		await expect(c.me.photographer.setMetadataDefault(['gps' as 'location'])).rejects.toThrow(
			InvalidInputError
		);
		const after = await c.me.albums.create({ title: 'After' });
		expect(after.metadataRemove).toEqual(['location', 'camera']);
		// Changing the default leaves existing albums alone.
		expect((await c.me.albums.get(before.id)).metadataRemove).toEqual(['location']);

		await c.me.photographer.setMetadataDefault([]);
		expect(await c.me.albums.create({ title: 'Keep' })).toMatchObject({
			metadataRemove: [],
			keepLocation: true
		});
	});

	it('keepLocation and metadataRemove stay in step', async () => {
		const c = await makeAccount(env, 'Step Studio');
		const { id } = await c.me.albums.create({ title: 'Album' });
		let album = await c.me.albums.update(id, { metadataRemove: ['dates', 'location'] });
		expect(album).toMatchObject({ metadataRemove: ['location', 'dates'], keepLocation: false });
		album = await c.me.albums.update(id, { keepLocation: true });
		expect(album).toMatchObject({ metadataRemove: ['dates'], keepLocation: true });
		album = await c.me.albums.update(id, { keepLocation: false });
		expect(album).toMatchObject({ metadataRemove: ['location', 'dates'], keepLocation: false });
		album = await c.me.albums.update(id, { metadataRemove: [] });
		expect(album).toMatchObject({ metadataRemove: [], keepLocation: true });
	});

	it('an album from before reads its choice from keepLocation', async () => {
		const c = await makeAccount(env, 'Old Studio');
		const { id } = await c.me.albums.create({ title: 'Old' });
		await env.db
			.update(album)
			.set({ metadataRemove: null, keepLocation: true })
			.where(eq(album.id, id));
		expect(albumRemoves(await c.me.albums.get(id))).toEqual([]);
		await env.db.update(album).set({ keepLocation: false }).where(eq(album.id, id));
		expect(albumRemoves(await c.me.albums.get(id))).toEqual(['location']);
	});
});

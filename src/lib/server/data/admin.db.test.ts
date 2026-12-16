import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { ConflictError, InvalidInputError, NotFoundError } from './errors.ts';
import { adminAction, album } from './schema.ts';
import { makeAccount, testDataLayer, uploadInput } from './test-fixtures.ts';

// The platform admin (step 24): suspensions, takedowns, reports and invite codes, and that
// each is enforced and recorded.

const env = testDataLayer();
afterAll(() => env.pool.end());
const admin = env.data.admin;
const BY = 'admin@delightbox.test';

const urlKeyOf = async (albumId: string) => {
	const [row] = await env.db.select({ key: album.urlKey }).from(album).where(eq(album.id, albumId));
	return row.key;
};

/** A published album clients can open. */
async function published(name: string) {
	const a = await makeAccount(env, name);
	await a.me.albums.setStatus(a.albumId, 'published');
	const key = await urlKeyOf(a.albumId);
	expect(await env.data.findGalleryByKey(key)).not.toBeNull();
	return { a, key };
}

const actionsOn = (photographerId: string) =>
	env.db.select().from(adminAction).where(eq(adminAction.photographerId, photographerId));

describe('suspending an account', () => {
	it('takes its galleries offline and pauses uploads until lifted, with a record', async () => {
		const { a, key } = await published('Suspended studio');
		await admin.suspend(BY, a.id, 'Unpaid for 30 days');
		expect(await env.data.findGalleryByKey(key)).toBeNull();
		const me = await a.me.photographer.get();
		expect(me.suspendReason).toBe('Unpaid for 30 days');
		const refused = await a.me.uploads
			.start(a.albumId, uploadInput('new.jpg'))
			.catch((e: unknown) => e);
		expect(refused).toBeInstanceOf(ConflictError);
		expect((refused as ConflictError).code).toBe('suspended');
		// Suspending twice is refused rather than recorded twice.
		await expect(admin.suspend(BY, a.id, 'Again')).rejects.toBeInstanceOf(NotFoundError);

		await admin.unsuspend(BY, a.id, 'Paid in full');
		expect(await env.data.findGalleryByKey(key)).not.toBeNull();
		expect((await a.me.photographer.get()).suspendedAt).toBeNull();
		const record = await actionsOn(a.id);
		expect(record.map((r) => [r.action, r.adminEmail, r.reason])).toEqual(
			expect.arrayContaining([
				['suspend', BY, 'Unpaid for 30 days'],
				['unsuspend', BY, 'Paid in full']
			])
		);
	});

	it('needs a reason', async () => {
		const a = await makeAccount(env, 'No reason');
		await expect(admin.suspend(BY, a.id, '  ')).rejects.toBeInstanceOf(InvalidInputError);
		expect((await a.me.photographer.get()).suspendedAt).toBeNull();
		expect(await actionsOn(a.id)).toEqual([]);
	});
});

describe('taking down an album', () => {
	it('stops the gallery opening and being published again, then restores it', async () => {
		const { a, key } = await published('Taken down');
		await admin.takeDown(BY, a.albumId, 'Copyright complaint upheld');
		expect(await env.data.findGalleryByKey(key)).toBeNull();
		const own = await a.me.albums.get(a.albumId);
		expect(own).toMatchObject({ takedownReason: 'Copyright complaint upheld' });
		await a.me.albums.setStatus(a.albumId, 'draft');
		const publish = await a.me.albums.setStatus(a.albumId, 'published').catch((e: unknown) => e);
		expect((publish as ConflictError).code).toBe('taken_down');

		await admin.restoreAlbum(BY, a.albumId, 'Owner showed a licence');
		await a.me.albums.setStatus(a.albumId, 'published');
		expect(await env.data.findGalleryByKey(key)).not.toBeNull();
		const record = await actionsOn(a.id);
		expect(
			record
				.filter((r) => r.albumId === a.albumId)
				.map((r) => r.action)
				.sort()
		).toEqual(['restore_album', 'take_down']);
	});
});

describe('reports', () => {
	it('records a report, shows photos only while open (each look recorded), and resolves', async () => {
		const { a } = await published('Reported');
		const id = await env.data.contentReports.create(
			{ albumId: a.albumId, photographerId: a.id },
			{
				category: 'privacy',
				details: 'A photo of my daughter I did not agree to',
				reporterEmail: ''
			}
		);
		const { open } = await admin.reports();
		expect(open.find((r) => r.id === id)).toMatchObject({
			category: 'privacy',
			reporterEmail: null,
			albumTitle: `Reported wedding`
		});

		expect(await admin.openReportedAlbum(BY, id)).toEqual({
			photographerId: a.id,
			albumId: a.albumId
		});
		expect((await actionsOn(a.id)).filter((r) => r.action === 'view_reported_photos')).toHaveLength(
			1
		);

		await admin.takeDown(BY, a.albumId, 'Removed at the parent’s request', id);
		await admin.resolveReport(BY, id, 'Album taken down');
		await expect(admin.openReportedAlbum(BY, id)).rejects.toBeInstanceOf(NotFoundError);
		await expect(admin.resolveReport(BY, id, 'Again')).rejects.toBeInstanceOf(NotFoundError);
		const { report } = await admin.report(id);
		expect(report).toMatchObject({ status: 'resolved', resolvedBy: BY });
	});

	it('checks what visitors send', async () => {
		const a = await makeAccount(env, 'Report checks');
		const gallery = { albumId: a.albumId, photographerId: a.id };
		for (const bad of [
			{ category: 'spam', details: 'Long enough details here' },
			{ category: 'other', details: 'short' },
			{ category: 'other', details: 'Long enough details here', reporterEmail: 'not-an-email' }
		])
			await expect(
				// @ts-expect-error: checking what the server refuses
				env.data.contentReports.create(gallery, bad)
			).rejects.toBeInstanceOf(InvalidInputError);
	});
});

describe('invite codes', () => {
	it('makes a code sign-up accepts, and revokes it', async () => {
		const made = await admin.createInvite(BY, { uses: 2, days: 7, note: 'Beta: Sam' });
		expect(made.code).toMatch(/^[2-9A-Z]{4}-[2-9A-Z]{4}-[2-9A-Z]{4}$/);
		const listed = (await admin.invites()).find((i) => i.id === made.id);
		expect(listed).toMatchObject({ note: 'Beta: Sam', usesLeft: 2, usable: true });
		const signUp = (email: string) =>
			env.data.signup.start({ email, inviteCode: made.code, businessName: 'Sam Photo' });
		expect(await signUp('sam@invite.test')).toBe(true);

		await admin.revokeInvite(BY, made.id);
		expect((await admin.invites()).find((i) => i.id === made.id)?.usable).toBe(false);
		expect(await signUp('sam2@invite.test')).toBe(false);
		await expect(admin.revokeInvite(BY, made.id)).rejects.toBeInstanceOf(NotFoundError);
		await expect(admin.createInvite(BY, { uses: 0, days: 7, note: '' })).rejects.toBeInstanceOf(
			InvalidInputError
		);
	});
});

describe('accounts', () => {
	it('lists accounts with storage, and shows one with its albums', async () => {
		const a = await makeAccount(env, 'Listed studio');
		const row = (await admin.accounts()).find((r) => r.id === a.id);
		expect(row).toMatchObject({ businessName: 'Listed studio', storedBytes: 80_000_000 });
		const one = await admin.account(a.id);
		expect(one.albums.map((x) => x.id)).toContain(a.albumId);
		expect(one.albums.find((x) => x.id === a.albumId)).toMatchObject({ photoCount: 4 });
		await expect(admin.account('nobodyxxxxxxxxxxxxxxxxxxx')).rejects.toBeInstanceOf(NotFoundError);
	});
});

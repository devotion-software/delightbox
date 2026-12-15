import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sha256, verifySecret } from '../secrets.ts';
import { CODE_ATTEMPTS } from './client-access.ts';
import { InvalidInputError } from './errors.ts';
import { album, clientCode, clientSession } from './schema.ts';
import { makeAccount, testDataLayer } from './test-fixtures.ts';

// Album access (step 13): the photographer's settings and the client sessions they govern.

const env = testDataLayer();
afterAll(() => env.pool.end());

let a: Awaited<ReturnType<typeof makeAccount>>;
beforeAll(async () => {
	a = await makeAccount(env, 'Access Studio');
});

const row = async (albumId: string) => {
	const [r] = await env.db.select().from(album).where(eq(album.id, albumId));
	return r;
};
const day = 24 * 3600_000;
/** The data layer's clock is frozen in tests; times are relative to it. */
const at = (ms: number) => new Date(env.clock.now.getTime() + ms);

async function session(
	albumId: string,
	token: string,
	extra: { invite?: { id: string; email: string } } = {}
) {
	const r = await row(albumId);
	await env.data.clientAccess.startSession({
		albumId,
		photographerId: r.photographerId,
		accessVersion: r.accessVersion,
		via: extra.invite ? 'email' : 'pin',
		tokenHash: sha256(token),
		expiresAt: at(30 * day),
		...extra
	});
}
const findSession = async (albumId: string, token: string) =>
	env.data.clientAccess.findSession(albumId, sha256(token), (await row(albumId)).accessVersion);

describe('access settings', () => {
	it('generates a PIN once, stores only its hash, and keeps it until asked for a new one', async () => {
		const access = a.me.access;
		const { pin } = await access.set(a.albumId, { mode: 'pin' });
		expect(pin).toMatch(/^\d{6}$/);
		const stored = (await row(a.albumId)).pinHash!;
		expect(stored).not.toContain(pin);
		expect(await verifySecret(pin!, stored)).toBe(true);

		const version = (await row(a.albumId)).accessVersion;
		expect(await access.set(a.albumId, { mode: 'pin' })).toEqual({});
		expect((await row(a.albumId)).accessVersion).toBe(version); // saving again changes nothing

		const again = await access.set(a.albumId, { mode: 'pin', newPin: true });
		expect(again.pin).toMatch(/^\d{6}$/);
		expect((await row(a.albumId)).accessVersion).toBe(version + 1);
		expect(await access.set(a.albumId, { mode: 'pin', pin: '012 345' })).toEqual({ pin: '012345' });
		expect((await access.get(a.albumId)).pinSet).toBe(true);
	});

	it('needs a password of 8 to 100 characters, and refuses secrets for the wrong mode', async () => {
		const access = a.me.access;
		await expect(access.set(a.secondAlbumId, { mode: 'password' })).rejects.toThrow(
			InvalidInputError
		);
		await expect(
			access.set(a.secondAlbumId, { mode: 'password', password: 'short' })
		).rejects.toThrow(InvalidInputError);
		await expect(
			access.set(a.secondAlbumId, { mode: 'share_link', pin: '123456' })
		).rejects.toThrow(InvalidInputError);
		await expect(access.set(a.secondAlbumId, { mode: 'pin', pin: '12345' })).rejects.toThrow(
			InvalidInputError
		);
		await access.set(a.secondAlbumId, { mode: 'password', password: 'garden party 2026' });
		const r = await row(a.secondAlbumId);
		expect(await verifySecret('garden party 2026', r.passwordHash)).toBe(true);
		expect(await access.get(a.secondAlbumId)).toMatchObject({
			mode: 'password',
			passwordSet: true
		});
	});

	it('changing access signs clients out; saving the same settings does not', async () => {
		await a.me.access.set(a.albumId, { mode: 'pin' });
		await session(a.albumId, 'client-1');
		expect(await findSession(a.albumId, 'client-1')).not.toBeNull();
		await a.me.access.set(a.albumId, { mode: 'pin' });
		expect(await findSession(a.albumId, 'client-1')).not.toBeNull();
		await a.me.access.set(a.albumId, { mode: 'password', password: 'new password' });
		expect(await findSession(a.albumId, 'client-1')).toBeNull();
	});

	it('a session opens only its own album, and not after it expires', async () => {
		await session(a.albumId, 'client-2');
		const r = await row(a.secondAlbumId);
		expect(
			await env.data.clientAccess.findSession(a.secondAlbumId, sha256('client-2'), r.accessVersion)
		).toBeNull();
		await env.db
			.update(clientSession)
			.set({ expiresAt: at(-1000) })
			.where(eq(clientSession.tokenHash, sha256('client-2')));
		expect(await findSession(a.albumId, 'client-2')).toBeNull();
		const purged = await env.data.clientAccess.purgeExpired();
		expect(purged.sessions).toBeGreaterThanOrEqual(1);
	});

	it('invite links: made on choosing the mode, replaced, switched off', async () => {
		const access = a.me.access;
		const { inviteToken } = await access.set(a.secondAlbumId, { mode: 'invite_link' });
		expect(inviteToken).toMatch(/^[0-9a-z]{32}$/);
		// Drafts are not reachable, even by link.
		expect(await env.data.clientAccess.keyForInviteLink(sha256(inviteToken!))).toBeNull();

		const { inviteToken: none } = await access.set(a.albumId, { mode: 'invite_link' });
		const key = (await row(a.albumId)).urlKey;
		expect(await env.data.clientAccess.keyForInviteLink(sha256(none!))).toBe(key);
		expect(await access.set(a.albumId, { mode: 'invite_link' })).toEqual({}); // keeps the link

		const replaced = await access.newInviteLink(a.albumId);
		expect(await env.data.clientAccess.keyForInviteLink(sha256(none!))).toBeNull();
		expect(await env.data.clientAccess.keyForInviteLink(sha256(replaced))).toBe(key);

		await access.disableInviteLink(a.albumId);
		expect(await env.data.clientAccess.keyForInviteLink(sha256(replaced))).toBeNull();
		expect(await access.get(a.albumId)).toMatchObject({
			inviteLinkSet: true,
			inviteLinkEnabled: false
		});
		// Choosing the mode again makes a fresh link rather than reviving the old one.
		const fresh = await access.set(a.albumId, { mode: 'invite_link' });
		expect(fresh.inviteToken).toBeDefined();
		expect(await env.data.clientAccess.keyForInviteLink(sha256(replaced))).toBeNull();

		// A link stops working when the album uses another mode.
		await access.set(a.albumId, { mode: 'share_link' });
		expect(await env.data.clientAccess.keyForInviteLink(sha256(fresh.inviteToken!))).toBeNull();
	});
});

describe('invited emails and codes', () => {
	it('stores addresses lower-cased, skips repeats and refuses bad ones', async () => {
		const access = a.me.access;
		const list = await access.addInvites(a.albumId, [
			' Ada@Example.com ',
			'ada@example.com',
			'grace@example.com'
		]);
		expect(list.map((i) => i.email)).toEqual(
			expect.arrayContaining(['ada@example.com', 'grace@example.com'])
		);
		const again = await access.addInvites(a.albumId, ['ADA@example.com']);
		expect(again).toHaveLength(list.length);
		await expect(access.addInvites(a.albumId, ['not an email'])).rejects.toThrow(InvalidInputError);
		await expect(access.addInvites(a.albumId, [])).rejects.toThrow(InvalidInputError);
	});

	it('a code works once, for its own address, and only the newest code counts', async () => {
		const ca = env.data.clientAccess;
		const invite = (await ca.findInvite(a.albumId, 'ada@example.com'))!;
		const soon = at(600_000);
		await ca.saveCode(invite.id, sha256('111111'), soon);
		await ca.saveCode(invite.id, sha256('222222'), soon);
		expect(await ca.useCode(a.albumId, 'ada@example.com', sha256('111111'))).toBeNull();
		expect(await ca.useCode(a.albumId, 'grace@example.com', sha256('222222'))).toBeNull();
		expect(await ca.useCode(a.secondAlbumId, 'ada@example.com', sha256('222222'))).toBeNull();
		expect(await ca.useCode(a.albumId, 'ada@example.com', sha256('222222'))).toEqual(invite);
		expect(await ca.useCode(a.albumId, 'ada@example.com', sha256('222222'))).toBeNull();
	});

	it(`a code stops working after ${CODE_ATTEMPTS} tries, or when it expires`, async () => {
		const ca = env.data.clientAccess;
		const invite = (await ca.findInvite(a.albumId, 'grace@example.com'))!;
		await ca.saveCode(invite.id, sha256('333333'), at(600_000));
		for (let i = 0; i < CODE_ATTEMPTS; i++)
			expect(await ca.useCode(a.albumId, 'grace@example.com', sha256('000000'))).toBeNull();
		expect(await ca.useCode(a.albumId, 'grace@example.com', sha256('333333'))).toBeNull();

		await ca.saveCode(invite.id, sha256('444444'), at(-1));
		expect(await ca.useCode(a.albumId, 'grace@example.com', sha256('444444'))).toBeNull();
		expect((await ca.purgeExpired()).codes).toBeGreaterThanOrEqual(1);
		expect(
			await env.db.select().from(clientCode).where(eq(clientCode.inviteId, invite.id))
		).toEqual([]);
	});

	it('removing an address signs that person out, and only them', async () => {
		const ca = env.data.clientAccess;
		await a.me.access.set(a.albumId, { mode: 'invite_emails' });
		const ada = (await ca.findInvite(a.albumId, 'ada@example.com'))!;
		const grace = (await ca.findInvite(a.albumId, 'grace@example.com'))!;
		await session(a.albumId, 'ada-browser', { invite: ada });
		await session(a.albumId, 'grace-browser', { invite: grace });
		await a.me.access.removeInvite(a.albumId, ada.id);
		expect(await findSession(a.albumId, 'ada-browser')).toBeNull();
		expect(await findSession(a.albumId, 'grace-browser')).toMatchObject({
			via: 'email',
			email: 'grace@example.com'
		});
		expect(await ca.findInvite(a.albumId, 'ada@example.com')).toBeNull();
	});
});

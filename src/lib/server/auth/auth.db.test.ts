import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { inviteCode, photographer, signupClaim, user, verification } from '../data/schema.ts';
import { testAuth } from './test-auth.ts';

const t = testAuth();
const { env, call, codes, fresh, startSignup, signUp } = t;
afterAll(() => env.pool.end());
beforeEach(() => {
	env.clock.now = new Date();
});

const userByEmail = async (email: string) =>
	(await env.db.select().from(user).where(eq(user.email, email)))[0];
const getSession = (headers: Record<string, string>) =>
	t.auth.api.getSession({ headers: new Headers(headers) });

describe('sign-up', () => {
	it('creates the user and photographer, uses the invite and clears the claim', async () => {
		const { email, cookie, token } = await signUp('Amelia Hart Photography');
		const u = await userByEmail(email);
		expect(u.emailVerified).toBe(true);
		const [p] = await env.db.select().from(photographer).where(eq(photographer.userId, u.id));
		expect(p.businessName).toBe('Amelia Hart Photography');
		expect(p.slug).toMatch(/^amelia-hart-photography/);
		expect(await env.db.select().from(signupClaim).where(eq(signupClaim.email, email))).toEqual([]);
		expect(cookie).toMatch(/session_token=/);
		expect(token).not.toBe('');
	});

	it('refuses a wrong, used-up or expired invite', async () => {
		const { email, ip } = fresh();
		expect(
			await startSignup({ email, inviteCode: 'AAAA-BBBB-CCCC', businessName: 'X' }, ip)
		).toEqual({
			ok: false,
			error: 'invalid_invite'
		});

		const used = await env.data.signup.createInvite({ uses: 1, days: 1 });
		const first = fresh();
		expect(
			await startSignup(
				{ email: first.email, inviteCode: used.code, businessName: 'First' },
				first.ip
			)
		).toEqual({ ok: true });
		const firstIn = await call(
			'/sign-in/email-otp',
			{ email: first.email, otp: codes.get(first.email) },
			{ ip: first.ip }
		);
		expect(firstIn.status).toBe(200);
		const second = fresh();
		expect(
			(
				await startSignup(
					{ email: second.email, inviteCode: used.code, businessName: 'S' },
					second.ip
				)
			).ok
		).toBe(false);

		const old = await env.data.signup.createInvite({ uses: 5, days: 1 });
		env.clock.now = new Date(Date.now() + 2 * 86_400_000);
		const third = fresh();
		expect(
			(await startSignup({ email: third.email, inviteCode: old.code, businessName: 'T' }, third.ip))
				.ok
		).toBe(false);
	});

	it('accepts the code typed in lower case with spaces', async () => {
		const { code } = await env.data.signup.createInvite({ uses: 1, days: 1 });
		const { email, ip } = fresh();
		const typed = ` ${code.toLowerCase().replaceAll('-', ' ')} `;
		expect(await startSignup({ email, inviteCode: typed, businessName: 'Y' }, ip)).toEqual({
			ok: true
		});
	});

	it('lets only one of two people sharing a single-use invite finish', async () => {
		const { code } = await env.data.signup.createInvite({ uses: 1, days: 1 });
		const a = fresh();
		const b = fresh();
		expect(
			await startSignup({ email: a.email, inviteCode: code, businessName: 'A' }, a.ip)
		).toEqual({ ok: true });
		expect(
			await startSignup({ email: b.email, inviteCode: code, businessName: 'B' }, b.ip)
		).toEqual({ ok: true });
		const results = await Promise.all([
			call('/sign-in/email-otp', { email: a.email, otp: codes.get(a.email) }, { ip: a.ip }),
			call('/sign-in/email-otp', { email: b.email, otp: codes.get(b.email) }, { ip: b.ip })
		]);
		expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
		const [row] = await env.db
			.select()
			.from(inviteCode)
			.where(eq(inviteCode.codeHash, (await import('../data/signup.ts')).hashInviteCode(code)));
		expect(row.usesLeft).toBe(0);
	});

	it('never creates a user without an invite, even with a valid code', async () => {
		const { email, ip } = fresh();
		// A code made on the server for an address with no claim (an attacker cannot get one
		// by email, but the database gate must hold on its own).
		const otp = await t.auth.api.createVerificationOTP({ body: { email, type: 'sign-in' } });
		const res = await call('/sign-in/email-otp', { email, otp }, { ip });
		expect(res.status).toBe(403);
		expect(await res.json()).toMatchObject({ code: 'INVITE_REQUIRED' });
		expect(await userByEmail(email)).toBeUndefined();
	});

	it('just sends a sign-in code if the email already has an account', async () => {
		const existing = await signUp();
		const { code } = await env.data.signup.createInvite({ uses: 1, days: 1 });
		codes.delete(existing.email);
		env.clock.now = new Date(Date.now() + 2 * 60_000); // past the 1-a-minute code limit
		expect(
			(
				await startSignup(
					{ email: existing.email, inviteCode: code, businessName: 'Z' },
					existing.ip
				)
			).ok
		).toBe(true);
		const res = await call(
			'/sign-in/email-otp',
			{ email: existing.email, otp: codes.get(existing.email) },
			{ ip: existing.ip }
		);
		expect(res.status).toBe(200);
		const owned = await env.db
			.select()
			.from(photographer)
			.where(eq(photographer.userId, (await userByEmail(existing.email)).id));
		expect(owned).toHaveLength(1);
		const [invite] = await env.db
			.select()
			.from(inviteCode)
			.where(eq(inviteCode.codeHash, (await import('../data/signup.ts')).hashInviteCode(code)));
		expect(invite.usesLeft).toBe(1); // not used up
	});
});

describe('sign-in with an emailed code', () => {
	it('sends nothing to an unknown address, with the same response', async () => {
		const known = await signUp();
		env.clock.now = new Date(Date.now() + 2 * 60_000);
		const unknown = fresh();
		const a = await call(
			'/email-otp/send-verification-otp',
			{ email: unknown.email, type: 'sign-in' },
			{ ip: unknown.ip }
		);
		const b = await call(
			'/email-otp/send-verification-otp',
			{ email: known.email, type: 'sign-in' },
			{ ip: known.ip }
		);
		expect([a.status, b.status]).toEqual([200, 200]);
		expect(await a.json()).toEqual(await b.json());
		expect(codes.has(unknown.email)).toBe(false);
		expect(codes.has(known.email)).toBe(true);
	});

	it('stores codes hashed', async () => {
		const { email, ip } = fresh();
		const { code } = await env.data.signup.createInvite({ uses: 1, days: 1 });
		await startSignup({ email, inviteCode: code, businessName: 'H' }, ip);
		const rows = await env.db.select().from(verification);
		const sent = codes.get(email)!;
		expect(rows.length).toBeGreaterThan(0);
		for (const r of rows) expect(r.value).not.toContain(sent);
	});

	it('stops accepting a code after 3 wrong tries', async () => {
		const existing = await signUp();
		env.clock.now = new Date(Date.now() + 2 * 60_000);
		await call(
			'/email-otp/send-verification-otp',
			{ email: existing.email, type: 'sign-in' },
			{ ip: existing.ip }
		);
		const right = codes.get(existing.email)!;
		const wrong = right === '000000' ? '111111' : '000000';
		for (let i = 0; i < 3; i++) {
			expect(
				(
					await call(
						'/sign-in/email-otp',
						{ email: existing.email, otp: wrong },
						{ ip: existing.ip }
					)
				).status
			).toBe(400);
		}
		const res = await call(
			'/sign-in/email-otp',
			{ email: existing.email, otp: right },
			{ ip: existing.ip }
		);
		expect(res.status).toBe(403);
	});

	it('refuses an expired code', async () => {
		const existing = await signUp();
		env.clock.now = new Date(Date.now() + 2 * 60_000);
		await call(
			'/email-otp/send-verification-otp',
			{ email: existing.email, type: 'sign-in' },
			{ ip: existing.ip }
		);
		await env.db
			.update(verification)
			.set({ expiresAt: new Date(Date.now() - 1000) })
			.where(eq(verification.identifier, `sign-in-otp-${existing.email}`));
		const res = await call(
			'/sign-in/email-otp',
			{ email: existing.email, otp: codes.get(existing.email) },
			{ ip: existing.ip }
		);
		expect(res.status).toBe(400);
	});

	it('allows one code a minute per address, with Retry-After', async () => {
		const existing = await signUp();
		const res = await call(
			'/email-otp/send-verification-otp',
			{ email: existing.email, type: 'sign-in' },
			{ ip: existing.ip }
		);
		expect(res.status).toBe(429);
		expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
	});

	it('limits code guesses per IP', async () => {
		const { ip } = fresh();
		const statuses = [];
		for (let i = 0; i < 31; i++) {
			const res = await call(
				'/sign-in/email-otp',
				{ email: `x${i}@example.com`, otp: '123456' },
				{ ip }
			);
			statuses.push(res.status);
		}
		expect(statuses.slice(0, 30).every((s) => s === 400)).toBe(true);
		expect(statuses[30]).toBe(429);
	});
});

describe('sessions', () => {
	it('works with the cookie and with the bearer token, and each finds its own photographer', async () => {
		const a = await signUp('Studio A');
		const b = await signUp('Studio B');
		const byCookie = await getSession({ cookie: a.cookie });
		const byToken = await getSession({ authorization: `Bearer ${b.token}` });
		expect(byCookie?.user.email).toBe(a.email);
		expect(byToken?.user.email).toBe(b.email);
		const pa = await env.data.signup.photographerForUser(byCookie!.user.id, byCookie!.user.email);
		const pb = await env.data.signup.photographerForUser(byToken!.user.id, byToken!.user.email);
		expect(pa).not.toBe(pb);
		expect((await env.data.forPhotographer(pa!).photographer.get()).businessName).toBe('Studio A');
		expect((await env.data.forPhotographer(pb!).photographer.get()).businessName).toBe('Studio B');
	});

	it('signing out ends the session for cookie and token alike', async () => {
		const a = await signUp();
		expect((await call('/sign-out', {}, { bearer: a.token, ip: a.ip })).status).toBe(200);
		expect(await getSession({ authorization: `Bearer ${a.token}` })).toBeNull();
		expect(await getSession({ cookie: a.cookie })).toBeNull();
	});

	it('sets an HttpOnly, SameSite=Lax cookie lasting 30 days', async () => {
		const { setCookie } = await signUp();
		expect(setCookie).toMatch(/HttpOnly/i);
		expect(setCookie).toMatch(/SameSite=Lax/i);
		expect(setCookie).toMatch(/Max-Age=2592000/);
	});

	it('marks the cookie Secure on https', async () => {
		const https = testAuth('https://gallery.example');
		try {
			const { setCookie } = await https.signUp();
			expect(setCookie).toMatch(/^__Secure-/);
			expect(setCookie).toMatch(/; Secure/i);
		} finally {
			await https.env.pool.end();
		}
	});

	it('repairs a sign-up whose photographer step failed', async () => {
		const { email, ip } = fresh();
		const { code } = await env.data.signup.createInvite({ uses: 1, days: 1 });
		await startSignup({ email, inviteCode: code, businessName: 'Repair Co' }, ip);
		await env.data.signup.takeInvite(email); // as if the user insert happened, then a crash
		const [created] = await env.db.insert(user).values({ name: '', email }).$returningId();
		expect(await env.data.signup.photographerForUser(created.id, email)).toMatch(/^[0-9a-z]{25}$/);
	});
});

describe('HTTP surface', () => {
	it.each([
		'/sign-up/email',
		'/sign-in/email',
		'/request-password-reset',
		'/delete-user',
		'/email-otp/verify-email',
		'/forget-password/email-otp'
	])('%s is not reachable', async (path) => {
		const res = await call(path, { email: 'a@example.com', password: 'x', otp: '1' });
		expect(res.status).toBe(404);
	});

	it('only sends sign-in codes', async () => {
		const res = await call('/email-otp/send-verification-otp', {
			email: 'a@example.com',
			type: 'forget-password'
		});
		expect(res.status).toBe(400);
	});

	it('serves the session check', async () => {
		const a = await signUp();
		const res = await call('/get-session', undefined, { cookie: a.cookie });
		expect(((await res.json()) as { user: { email: string } }).user.email).toBe(a.email);
	});
});

describe('passkeys (server side; browser flow in step 6b)', () => {
	it('need a session to start registering', async () => {
		expect((await call('/passkey/generate-register-options', undefined)).status).toBe(401);
		const a = await signUp();
		const res = await call('/passkey/generate-register-options', undefined, { cookie: a.cookie });
		expect(res.status).toBe(200);
		const options = (await res.json()) as { rp: { id: string; name: string } };
		expect(options.rp).toEqual({ id: 'localhost', name: 'Delightbox' });
	});
});

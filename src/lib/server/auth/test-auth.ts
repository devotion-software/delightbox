// Test-only: a real Better Auth instance on the test database, with a fake mailer.
import { authDatabase } from '../data/auth-adapter.ts';
import { testDataLayer } from '../data/test-fixtures.ts';
import { newId } from '../ids.ts';
import { LIMITS } from '../limits.ts';
import { AUTH_BASE_PATH, createAuth } from './create.ts';
import { createSignupStarter } from './signup.ts';

export function testAuth(origin = 'http://localhost:5173') {
	const env = testDataLayer();
	const codes = new Map<string, string>(); // email → last code sent
	const auth = createAuth({
		database: authDatabase(env.db),
		secret: 'test-secret-test-secret-test-secret-0000',
		origin,
		appName: 'Delightbox',
		sendCode(email, code) {
			codes.set(email, code);
			return Promise.resolve();
		},
		mayReceiveCode: (email) => env.data.signup.mayReceiveCode(email),
		takeInvite: (email) => env.data.signup.takeInvite(email),
		onUserCreated: (u) => env.data.signup.photographerForUser(u.id, u.email),
		checkLimit: (name, values) => env.data.rateLimits.hit(name, LIMITS[name], values),
		clientIp: (request) => request.headers.get('x-test-ip') ?? '192.0.2.1'
	});
	const startSignup = createSignupStarter({
		signup: env.data.signup,
		auth,
		checkLimit: (name, values) => env.data.rateLimits.hit(name, LIMITS[name], values)
	});

	/** An HTTP request to Better Auth, as a browser or app would send it. */
	function call(
		path: string,
		body?: object,
		opts: { ip?: string; cookie?: string; bearer?: string; method?: string } = {}
	) {
		const headers = new Headers({ origin, 'x-test-ip': opts.ip ?? '192.0.2.1' });
		if (body) headers.set('content-type', 'application/json');
		if (opts.cookie) headers.set('cookie', opts.cookie);
		if (opts.bearer) headers.set('authorization', `Bearer ${opts.bearer}`);
		return auth.handler(
			new Request(origin + AUTH_BASE_PATH + path, {
				method: opts.method ?? (body ? 'POST' : 'GET'),
				headers,
				body: body ? JSON.stringify(body) : undefined
			})
		);
	}

	/** A fresh email and IP, so tests do not share rate limits. */
	const fresh = () => ({
		email: `${newId().slice(0, 10)}@example.com`,
		ip: `198.18.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`
	});

	/** Invite → sign-up → code sign-in. Returns the session cookie and bearer token. */
	async function signUp(businessName = 'North Light Studio') {
		const { email, ip } = fresh();
		const { code } = await env.data.signup.createInvite({ uses: 1, days: 30 });
		const started = await startSignup({ email, inviteCode: code, businessName }, ip);
		if (!started.ok) throw new Error(`sign-up failed: ${started.error}`);
		const res = await call('/sign-in/email-otp', { email, otp: codes.get(email) }, { ip });
		if (res.status !== 200) throw new Error(`sign-in failed: ${res.status} ${await res.text()}`);
		return { email, ip, ...sessionFrom(res) };
	}

	return { env, auth, codes, call, fresh, startSignup, signUp };
}

export function sessionFrom(res: Response) {
	const setCookie = res.headers.getSetCookie().find((c) => c.includes('session_token='));
	return {
		cookie: setCookie?.split(';')[0] ?? '',
		setCookie: setCookie ?? '',
		token: res.headers.get('set-auth-token') ?? ''
	};
}

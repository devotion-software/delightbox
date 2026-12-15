import { passkey } from '@better-auth/passkey';
import { betterAuth, type BetterAuthPlugin } from 'better-auth';
import type { DBAdapterInstance } from 'better-auth/adapters';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { bearer, emailOTP, openAPI } from 'better-auth/plugins';
import { newId } from '../ids.ts';
import type { LimitName, LimitOutcome, LimitValues } from '../limits.ts';
import { normaliseEmail } from '../limits.ts';

// Better Auth set-up, as a factory so tests can build one against the test database with a
// fake mailer and IP. The app's single instance is in ./index.ts.

export const AUTH_BASE_PATH = '/api/v1/auth';
export const CODE_MINUTES = 10;
export const SESSION_DAYS = 30;

/**
 * The only Better Auth endpoints reachable over HTTP. Everything else it ships (passwords,
 * email verification links, account deletion, ...) answers 404. Server code can still call
 * any endpoint through auth.api.
 */
export const HTTP_PATHS = new Set([
	'/get-session',
	'/sign-out',
	'/list-sessions',
	'/revoke-session',
	'/revoke-other-sessions',
	'/email-otp/send-verification-otp',
	'/sign-in/email-otp',
	'/passkey/generate-register-options',
	'/passkey/verify-registration',
	'/passkey/generate-authenticate-options',
	'/passkey/verify-authentication',
	'/passkey/list-user-passkeys',
	'/passkey/update-passkey',
	'/passkey/delete-passkey',
	'/open-api/generate-schema'
]);

export type AuthDeps = {
	database: (options: object) => DBAdapterInstance | ReturnType<DBAdapterInstance>;
	secret: string;
	/** The site's origin, e.g. https://example.com. Passkeys are tied to its host name. */
	origin: string;
	appName: string;
	/** Sends a sign-in code email. Must not wait for the email provider. */
	sendCode: (email: string, code: string) => Promise<void>;
	/** True if the email has an account or a sign-up in progress. Others get no code. */
	mayReceiveCode: (email: string) => Promise<boolean>;
	/** Takes one use of the email's claimed invite; false blocks creating the user. */
	takeInvite: (email: string) => Promise<boolean>;
	/** Creates the photographer at the end of sign-up. */
	onUserCreated: (user: { id: string; email: string }) => Promise<unknown>;
	checkLimit: <N extends LimitName>(name: N, values: LimitValues<N>) => Promise<LimitOutcome>;
	clientIp: (request: Request) => string;
	/** Header holding the visitor IP (stored on sessions only), e.g. cf-connecting-ip. */
	ipHeader?: string;
	/** Added last: SvelteKit's cookie plugin in the app, nothing in tests. */
	extraPlugins?: BetterAuthPlugin[];
};

export function createAuth(deps: AuthDeps) {
	const host = new URL(deps.origin).hostname;

	async function limit<N extends LimitName>(name: N, values: LimitValues<N>) {
		const outcome = await deps.checkLimit(name, values);
		if (!outcome.allowed) {
			throw new APIError(
				'TOO_MANY_REQUESTS',
				{ message: 'Too many attempts. Try again later.', code: 'TOO_MANY_REQUESTS' },
				{ 'retry-after': String(outcome.retryAfterSeconds) }
			);
		}
	}

	return betterAuth({
		appName: deps.appName,
		baseURL: deps.origin,
		basePath: AUTH_BASE_PATH,
		secret: deps.secret,
		trustedOrigins: [deps.origin],
		database: deps.database,

		// No passwords anywhere (CLAUDE.md stack). Off by default; stated so it stays off.
		emailAndPassword: { enabled: false },

		session: {
			expiresIn: SESSION_DAYS * 86_400,
			updateAge: 86_400, // extend at most once a day
			// No cookie cache: signing a device out takes effect on its next request.
			cookieCache: { enabled: false }
		},

		// Better Auth's own limiter counts in each container's memory, so two containers in a
		// deploy would each allow the full amount. Ours (MariaDB) runs in hooks.before instead.
		rateLimit: { enabled: false },

		advanced: {
			database: { generateId: () => newId() },
			ipAddress: { ipAddressHeaders: deps.ipHeader ? [deps.ipHeader] : [] },
			useSecureCookies: deps.origin.startsWith('https://')
		},

		hooks: {
			before: createAuthMiddleware(async (ctx) => {
				const request = ctx.request;
				if (!request) return; // a call from our own server code (auth.api), not HTTP

				if (!HTTP_PATHS.has(ctx.path)) throw new APIError('NOT_FOUND');
				const ip = deps.clientIp(request);
				const body = (ctx.body ?? {}) as { email?: unknown; type?: unknown };
				const email = typeof body.email === 'string' ? normaliseEmail(body.email) : '';

				switch (ctx.path) {
					case '/get-session':
						return;
					case '/email-otp/send-verification-otp':
						if (body.type !== 'sign-in') throw new APIError('BAD_REQUEST');
						return limit('signinCodeRequest', { email, emailMinute: email, ip });
					case '/sign-in/email-otp':
						return limit('signinCodeGuess', { ip });
					default:
						return limit('authOther', { ip });
				}
			})
		},

		databaseHooks: {
			user: {
				create: {
					// Every way of creating a user passes here, so this is the invite gate.
					before: async (user) => {
						if (!(await deps.takeInvite(user.email))) {
							throw new APIError('FORBIDDEN', {
								message: 'An invite is needed to create an account',
								code: 'INVITE_REQUIRED'
							});
						}
					},
					after: async (user) => {
						await deps.onUserCreated(user);
					}
				}
			}
		},

		plugins: [
			emailOTP({
				otpLength: 6,
				expiresIn: CODE_MINUTES * 60,
				allowedAttempts: 3,
				storeOTP: 'hashed', // CLAUDE.md rule 4
				async sendVerificationOTP({ email, otp, type }) {
					if (type !== 'sign-in') return;
					// Unknown addresses get nothing, and the response is the same either way,
					// so nobody can find out which emails have accounts.
					if (!(await deps.mayReceiveCode(email))) return;
					await deps.sendCode(email, otp);
				}
			}),
			passkey({ rpID: host, rpName: deps.appName, origin: deps.origin }),
			bearer(), // native apps: Authorization: Bearer <token>
			openAPI({ disableDefaultReference: true }),
			...(deps.extraPlugins ?? [])
		]
	});
}

export type Auth = ReturnType<typeof createAuth>;

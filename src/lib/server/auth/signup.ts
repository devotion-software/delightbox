import { InvalidInputError } from '../data/errors.ts';
import type { DataLayer } from '../data/layer.ts';
import { normaliseEmail, type LimitName, type LimitOutcome, type LimitValues } from '../limits.ts';
import type { Auth } from './create.ts';

export type SignupResult =
	| { ok: true }
	| { ok: false; error: 'invalid_invite' }
	| { ok: false; error: 'invalid_input'; issues: unknown }
	| { ok: false; error: 'too_many_requests'; retryAfterSeconds: number };

type Deps = {
	signup: DataLayer['signup'];
	auth: Auth;
	checkLimit: <N extends LimitName>(name: N, values: LimitValues<N>) => Promise<LimitOutcome>;
};

const refused = (o: LimitOutcome): SignupResult | null =>
	o.allowed
		? null
		: { ok: false, error: 'too_many_requests', retryAfterSeconds: o.retryAfterSeconds };

/**
 * Step 1 of sign-up (POST /api/v1/signup, and the sign-up page in 6b): check the invite and
 * email a code. Step 2 is the normal code sign-in (POST /api/v1/auth/sign-in/email-otp),
 * which creates the account. If the email already has an account, this just sends a code.
 */
export function createSignupStarter({ signup, auth, checkLimit }: Deps) {
	return async function startSignup(
		input: { email?: unknown; inviteCode?: unknown; businessName?: unknown },
		ip: string
	): Promise<SignupResult> {
		const email = typeof input.email === 'string' ? normaliseEmail(input.email) : '';
		const limited = refused(await checkLimit('signupInviteGuess', { email, ip }));
		if (limited) return limited;

		try {
			const valid = await signup.start(input as Parameters<typeof signup.start>[0]);
			if (!valid) return { ok: false, error: 'invalid_invite' };
		} catch (error) {
			if (error instanceof InvalidInputError) {
				return { ok: false, error: 'invalid_input', issues: error.issues };
			}
			throw error;
		}

		const codeLimited = refused(
			await checkLimit('signinCodeRequest', { email, emailMinute: email, ip })
		);
		if (codeLimited) return codeLimited;
		await auth.api.sendVerificationOTP({ body: { email, type: 'sign-in' } });
		return { ok: true };
	};
}

import { passkeyClient } from '@better-auth/passkey/client';
import { emailOTPClient } from 'better-auth/client/plugins';
import { createAuthClient } from 'better-auth/svelte';

// The web app signs in through the same /api/v1/auth endpoints a native app uses
// (CLAUDE.md rule 6). Browser only: created on first use.

function create() {
	return createAuthClient({
		baseURL: `${window.location.origin}/api/v1/auth`,
		plugins: [emailOTPClient(), passkeyClient()]
	});
}

let client: ReturnType<typeof create> | undefined;
export const authClient = () => (client ??= create());

export type AuthFailure = { status: number; code?: string; retryAfter?: number };

/**
 * fetchOptions that record the failure details Better Auth's client drops (Retry-After).
 * Usage: const f = failure(); await authClient().x({ ..., fetchOptions: f.options }); f.value
 */
export function failure() {
	const state: { value: AuthFailure | null } = { value: null };
	return {
		get value() {
			return state.value;
		},
		options: {
			onError(ctx: { response: Response; error: Record<string, unknown> }) {
				const retry = Number(ctx.response.headers.get('retry-after'));
				const code = ctx.error.code;
				state.value = {
					status: ctx.response.status,
					code: typeof code === 'string' ? code : undefined,
					retryAfter: Number.isFinite(retry) && retry > 0 ? retry : undefined
				};
			}
		}
	};
}

/** Whether this browser can offer passkeys in the email field's autofill. */
export async function canAutofillPasskeys() {
	return (
		typeof window.PublicKeyCredential !== 'undefined' &&
		typeof PublicKeyCredential.isConditionalMediationAvailable === 'function' &&
		(await PublicKeyCredential.isConditionalMediationAvailable())
	);
}

export const passkeysSupported = () =>
	typeof window !== 'undefined' && typeof window.PublicKeyCredential !== 'undefined';

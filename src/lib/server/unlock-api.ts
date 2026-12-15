import { apiError } from './auth/access.ts';
import type { UnlockOutcome } from './client-unlock.ts';
import { tooManyRequests } from './limits.ts';

/** The client API's answer for an unlock attempt. */
export function unlockResponse(outcome: UnlockOutcome, success = 200) {
	if (outcome.ok)
		return success === 204
			? new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } })
			: Response.json({ ok: true }, { status: success, headers: { 'cache-control': 'no-store' } });
	switch (outcome.error) {
		case 'limited':
			return tooManyRequests(outcome);
		case 'missing':
			return apiError(404, 'not_found');
		case 'invalid_email':
			return apiError(400, 'invalid_input', {
				issues: [{ path: ['email'], message: 'Not an email address' }]
			});
		case 'wrong':
			return apiError(401, 'wrong_answer');
	}
}

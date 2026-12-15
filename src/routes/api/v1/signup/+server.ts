import { apiError } from '#lib/server/auth/access.ts';
import { startSignup } from '#lib/server/auth/index.ts';
import { tooManyRequests } from '#lib/server/limits.ts';
import type { RequestHandler } from './$types';

/** Sign-up step 1: { email, inviteCode, businessName }. Emails a code; see docs/API.md. */
export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	const body: unknown = await request.json().catch(() => null);
	if (typeof body !== 'object' || body === null) return apiError(400, 'invalid_input');

	const result = await startSignup(body, getClientAddress());
	if (result.ok) return Response.json({ ok: true });
	switch (result.error) {
		case 'too_many_requests':
			return tooManyRequests(result);
		case 'invalid_invite':
			return apiError(400, 'invalid_invite');
		case 'invalid_input':
			return apiError(400, 'invalid_input', { issues: result.issues });
	}
};

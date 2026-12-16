import { accountDeletion } from '#lib/server/accounts.ts';
import { api, ok } from '#lib/server/api.ts';
import { apiError } from '#lib/server/auth/access.ts';
import { checkLimit } from '#lib/server/rate-limit.ts';
import type { RequestHandler } from './$types';

/** What deleting the account would remove, and why it cannot be deleted now, if so (step 25). */
export const GET: RequestHandler = api(async ({ locals }) =>
	ok(await accountDeletion.preview(locals.photographerId!))
);

/** Emails a 6-digit code that confirms deletion (DELETE /me with it). */
export const POST: RequestHandler = api(async ({ locals }) => {
	const id = locals.photographerId!;
	const limit = await checkLimit('deletionCodeRequest', { account: id, accountMinute: id });
	if (!limit.allowed)
		return apiError(429, 'too_many_requests', { retryAfterSeconds: limit.retryAfterSeconds });
	await accountDeletion.requestCode(id);
	return ok({ sent: true }, 202);
});

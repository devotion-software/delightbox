import { accountDeletion } from '#lib/server/accounts.ts';
import { api, jsonBody, noContent } from '#lib/server/api.ts';
import { apiError } from '#lib/server/auth/access.ts';
import { forPhotographer } from '#lib/server/data/index.ts';
import { checkLimit } from '#lib/server/rate-limit.ts';
import { z } from 'zod';
import type { RequestHandler } from './$types';

/** The signed-in photographer. hooks.server.ts has already refused anyone signed out. */
export const GET: RequestHandler = async ({ locals }) => {
	const me = await forPhotographer(locals.photographerId!).photographer.get();
	return Response.json(
		{
			user: locals.user,
			photographer: {
				id: me.id,
				slug: me.slug,
				businessName: me.businessName,
				// Suspended by Delightbox (step 24): galleries offline, no new uploads.
				suspended: me.suspendedAt ? { at: me.suspendedAt, reason: me.suspendReason ?? '' } : null
			}
		},
		{ headers: { 'cache-control': 'no-store' } }
	);
};

/**
 * Deletes the account for good (step 25), with the code from POST /me/deletion. Final bills
 * go to Stripe first; a card that does not pay them stops the deletion (409).
 */
export const DELETE: RequestHandler = api(async (event) => {
	const id = event.locals.photographerId!;
	const { code } = await jsonBody(event.request, z.strictObject({ code: z.string().max(20) }));
	const limit = await checkLimit('deletionCodeGuess', { account: id });
	if (!limit.allowed)
		return apiError(429, 'too_many_requests', { retryAfterSeconds: limit.retryAfterSeconds });
	await accountDeletion.confirm(id, code);
	return noContent();
});

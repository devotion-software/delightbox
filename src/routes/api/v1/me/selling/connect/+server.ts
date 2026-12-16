import { api, noContent, ok } from '#lib/server/api.ts';
import { tooManyRequests } from '#lib/server/limits.ts';
import { checkLimit } from '#lib/server/rate-limit.ts';
import { selling } from '#lib/server/stripe.ts';
import type { RequestHandler } from './$types';

/**
 * Connects a Stripe account (step 26): makes one for the photographer if needed and returns
 * the address of Stripe's sign-up pages. Also for giving Stripe more details later.
 */
export const POST: RequestHandler = api(async ({ locals }) => {
	const id = locals.photographerId!;
	const limit = await checkLimit('sellerConnect', { account: id });
	if (!limit.allowed) return tooManyRequests(limit);
	return ok({ url: await selling.startConnect(id) });
});

/** Stops selling through the connected account. It stays the photographer's in Stripe. */
export const DELETE: RequestHandler = api(async ({ locals }) => {
	await selling.disconnect(locals.photographerId!);
	return noContent();
});

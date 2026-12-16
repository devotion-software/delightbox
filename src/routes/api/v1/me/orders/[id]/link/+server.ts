import { api, noContent } from '#lib/server/api.ts';
import { tooManyRequests } from '#lib/server/limits.ts';
import { checkLimit } from '#lib/server/rate-limit.ts';
import { orders } from '#lib/server/stripe.ts';
import type { RequestHandler } from './$types';

/** Emails the buyer a new private link to the order; the old one stops working (step 29). */
export const POST: RequestHandler = api(async ({ locals, params }) => {
	const limit = await checkLimit('orderLinkSend', { account: locals.photographerId! });
	if (!limit.allowed) return tooManyRequests(limit);
	await orders.sendNewLink(locals.photographerId!, params.id);
	return noContent();
});

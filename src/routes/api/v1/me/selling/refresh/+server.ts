import { api, ok } from '#lib/server/api.ts';
import { selling } from '#lib/server/stripe.ts';
import type { RequestHandler } from './$types';

/** Reads the connected account from Stripe now, e.g. back from Stripe's sign-up pages. */
export const POST: RequestHandler = api(async ({ locals }) => {
	await selling.refreshStatus(locals.photographerId!);
	return ok(await selling.view(locals.photographerId!));
});

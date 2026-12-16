import { api, ok } from '#lib/server/api.ts';
import { tooManyRequests } from '#lib/server/limits.ts';
import { checkLimit } from '#lib/server/rate-limit.ts';
import { stripeBilling } from '#lib/server/stripe.ts';
import type { RequestHandler } from './$types';

/**
 * Starts adding or replacing the card (step 22): returns the address of a Stripe Checkout page
 * that saves a card. Card details go to Stripe only. 409 billing_off while payments are off.
 */
export const POST: RequestHandler = api(async (event) => {
	const photographerId = event.locals.photographerId!;
	const limit = await checkLimit('cardSetup', { photographer: photographerId });
	if (!limit.allowed) return tooManyRequests(limit);
	return ok({ url: await stripeBilling.startCardSetup(photographerId) });
});

/** Removes the saved card. Bills are then emailed with a link to pay. */
export const DELETE: RequestHandler = api(async (event) => {
	await stripeBilling.removeCard(event.locals.photographerId!);
	return ok({ removed: true });
});

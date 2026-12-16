import { api, jsonBody, ok } from '#lib/server/api.ts';
import { forPhotographer } from '#lib/server/data/index.ts';
import { selling } from '#lib/server/stripe.ts';
import { z } from 'zod';
import type { RequestHandler } from './$types';

/**
 * Selling (step 26): online payment on or off, the instructions shown when it is off, the
 * connected Stripe account's status, and what (if anything) stops selling.
 */
export const GET: RequestHandler = api(async ({ locals }) =>
	ok(await selling.view(locals.photographerId!))
);

const settings = z.strictObject({
	onlinePayment: z.boolean().optional(),
	paymentInstructions: z.string().optional(),
	/** Prices a new paid album starts with, in pence (step 27); null for none. */
	defaultPhotoPricePence: z.number().nullable().optional(),
	defaultAlbumPricePence: z.number().nullable().optional()
});

export const PATCH: RequestHandler = api(async ({ locals, request }) => {
	const input = await jsonBody(request, settings);
	await forPhotographer(locals.photographerId!).selling.update(input);
	return ok(await selling.view(locals.photographerId!));
});

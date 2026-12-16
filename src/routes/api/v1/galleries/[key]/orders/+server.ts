import { api, jsonBody } from '#lib/server/api.ts';
import { withGallery } from '#lib/server/gallery-api.ts';
import { tooManyRequests } from '#lib/server/limits.ts';
import { checkLimit } from '#lib/server/rate-limit.ts';
import { orders } from '#lib/server/stripe.ts';
import { z } from 'zod';
import type { RequestHandler } from './$types';

/**
 * Checkout (step 28): places an order from the client's basket, priced again on the server.
 * Online payment: payUrl is Stripe's page to open. Otherwise the order awaits payment and the
 * buyer is emailed how to pay. The private order token is returned this once.
 */
export const POST: RequestHandler = api(async (event) => {
	const input = await jsonBody(
		event.request,
		z.strictObject({
			photoIds: z
				.array(z.string().regex(/^[0-9a-z]{25}$/))
				.max(10_000)
				.default([]),
			wholeAlbum: z.boolean().default(false),
			email: z.string().max(254),
			name: z.string().max(200)
		})
	);
	return withGallery(event, async (gallery, key) => {
		const limit = await checkLimit('orderPlace', { ip: event.getClientAddress() });
		if (!limit.allowed) return tooManyRequests(limit);
		const placed = await orders.place(gallery, key, input);
		return Response.json(
			{
				number: placed.number,
				token: placed.token,
				orderPath: `/orders/${placed.token}`,
				payUrl: placed.payUrl
			},
			{ status: 201 }
		);
	});
});

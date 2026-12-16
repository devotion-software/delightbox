import { error } from '@sveltejs/kit';
import { GALLERY_HEADERS } from '#lib/server/gallery-api.ts';
import { orderFor } from '#lib/server/order-api.ts';
import { orderView } from '#lib/server/order-view.ts';
import type { PageServerLoad } from './$types';

// The buyer's private order page (step 28): the link in their email, or where Stripe sends
// them back after paying. The token in the address is the only key.

export const load: PageServerLoad = async (event) => {
	event.setHeaders({ ...GALLERY_HEADERS, 'referrer-policy': 'no-referrer' });
	const access = await orderFor(event);
	if (access.status === 'limited') error(429, 'Too many requests. Please wait a few minutes.');
	if (access.status === 'missing') error(404, 'Order not found');
	return {
		order: await orderView(access.order, access.token),
		token: access.token,
		backFromStripe: event.url.searchParams.has('paid')
	};
};

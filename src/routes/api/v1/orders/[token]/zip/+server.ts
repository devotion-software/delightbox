import type { RequestEvent } from '@sveltejs/kit';
import { zipResponse } from '#lib/server/album-zips.ts';
import { apiError } from '#lib/server/auth/access.ts';
import { tooManyRequests } from '#lib/server/limits.ts';
import { withOrder } from '#lib/server/order-api.ts';
import { checkLimit } from '#lib/server/rate-limit.ts';
import { slugify } from '#lib/server/slugs.ts';
import { orders } from '#lib/server/stripe.ts';
import { zipEntries } from '#lib/server/zip-entries.ts';
import type { RequestHandler } from './$types';

/** Every photo the order paid for, as one zip (step 28); resumable like album zips. */
async function zip(event: RequestEvent<{ token: string }>, head: boolean) {
	return withOrder(event, async (order) => {
		const limit = await checkLimit('zipDownload', { ip: event.getClientAddress() });
		if (!limit.allowed) return tooManyRequests(limit);
		const photos = await orders.photosFor(order);
		if (photos.length === 0) return apiError(403, 'not_paid');
		return zipResponse(event, {
			entries: zipEntries(photos, null),
			filename: `${slugify(order.albumTitle, 60, 'photos')}-order-${order.number}.zip`,
			label: `order ${order.id}`,
			head
		});
	});
}

export const GET: RequestHandler = (event) => zip(event, false);
export const HEAD: RequestHandler = (event) => zip(event, true);

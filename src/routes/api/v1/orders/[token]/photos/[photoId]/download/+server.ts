import { apiError } from '#lib/server/auth/access.ts';
import { originalResponse } from '#lib/server/downloads.ts';
import { tooManyRequests } from '#lib/server/limits.ts';
import { withOrder } from '#lib/server/order-api.ts';
import { checkLimit } from '#lib/server/rate-limit.ts';
import { orders } from '#lib/server/stripe.ts';
import type { RequestHandler } from './$types';

/**
 * One clean original the order paid for (step 28), even on a watermarked album (rule 3: the
 * buyer is now entitled to it). 403 not_paid until the order is paid.
 */
export const GET: RequestHandler = (event) =>
	withOrder(event, async (order) => {
		const limit = await checkLimit('photoDownload', { ip: event.getClientAddress() });
		if (!limit.allowed) return tooManyRequests(limit);
		const photos = await orders.photosFor(order);
		if (photos.length === 0) return apiError(403, 'not_paid');
		const photo = photos.find((p) => p.id === event.params.photoId);
		if (!photo) return apiError(404, 'not_found');
		return originalResponse(photo);
	});

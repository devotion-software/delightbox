import { apiError } from '#lib/server/auth/access.ts';
import { api, dataFor, ok } from '#lib/server/api.ts';
import { costOfAdding } from '#lib/billing.ts';
import { billingView } from '#lib/server/billing.ts';
import { stripeBilling } from '#lib/server/stripe.ts';
import type { RequestHandler } from './$types';

/**
 * What storing `?bytes=` more adds to the bill, and whether it would be refused (step 23):
 * shown before an upload. Each file is still checked when its upload starts.
 */
export const GET: RequestHandler = api(async (event) => {
	const bytes = Number(event.url.searchParams.get('bytes'));
	if (!Number.isSafeInteger(bytes) || bytes < 0)
		return apiError(400, 'invalid_input', {
			issues: [{ path: ['bytes'], message: 'Give a whole number of bytes' }]
		});
	const data = dataFor(event);
	const cardRequired = stripeBilling.enabled;
	const [{ current }, block] = await Promise.all([
		billingView(data, { history: false, cardRequired }),
		data.billing.uploadBlock(bytes, { cardRequired })
	]);
	return ok({ ...costOfAdding(current, bytes), block });
});

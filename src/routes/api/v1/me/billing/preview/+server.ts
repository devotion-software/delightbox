import { apiError } from '#lib/server/auth/access.ts';
import { api, dataFor, ok } from '#lib/server/api.ts';
import { costOfAdding } from '#lib/billing.ts';
import { billingView } from '#lib/server/billing.ts';
import type { RequestHandler } from './$types';

/** What storing `?bytes=` more adds to the bill: before an upload (step 21). */
export const GET: RequestHandler = api(async (event) => {
	const bytes = Number(event.url.searchParams.get('bytes'));
	if (!Number.isSafeInteger(bytes) || bytes < 0)
		return apiError(400, 'invalid_input', {
			issues: [{ path: ['bytes'], message: 'Give a whole number of bytes' }]
		});
	const { current } = await billingView(dataFor(event));
	return ok(costOfAdding(current, bytes));
});

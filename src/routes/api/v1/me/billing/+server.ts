import { api, dataFor, jsonBody, ok } from '#lib/server/api.ts';
import { billingView } from '#lib/server/billing.ts';
import { stripeBilling } from '#lib/server/stripe.ts';
import { z } from 'zod';
import type { RequestHandler } from './$types';

/** Storage this month, the estimated bill, and past months (step 21). Amounts in pence. */
export const GET: RequestHandler = api(async (event) =>
	ok(await billingView(dataFor(event), { cardRequired: stripeBilling.enabled }))
);

const settings = z.strictObject({ capPence: z.number().int().nullable() });

/** Sets the monthly spending limit (step 23): pence, at least 100, or null for none. */
export const PATCH: RequestHandler = api(async (event) => {
	const { capPence } = await jsonBody(event.request, settings);
	const data = dataFor(event);
	await data.billing.setSpendCap(capPence);
	return ok(await billingView(data, { cardRequired: stripeBilling.enabled }));
});

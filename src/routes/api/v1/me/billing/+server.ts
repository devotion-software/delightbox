import { api, dataFor, ok } from '#lib/server/api.ts';
import { billingView } from '#lib/server/billing.ts';
import type { RequestHandler } from './$types';

/** Storage this month, the estimated bill, and past months (step 21). Amounts in pence. */
export const GET: RequestHandler = api(async (event) => ok(await billingView(dataFor(event))));

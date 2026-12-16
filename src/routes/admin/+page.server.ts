import { requireAdmin } from '#lib/server/admin.ts';
import { admin } from '#lib/server/data/index.ts';
import type { PageServerLoad } from './$types';

const FILTERS = ['all', 'failed', 'overdue', 'suspended', 'errors'] as const;
type Filter = (typeof FILTERS)[number];

/** Every account, with filters for the ones needing attention. */
export const load: PageServerLoad = async (event) => {
	requireAdmin(event);
	const asked = event.url.searchParams.get('show');
	const show: Filter = FILTERS.find((f) => f === asked) ?? 'all';
	const accounts = await admin.accounts();
	const matches = {
		all: () => true,
		failed: (a: (typeof accounts)[number]) => a.failedBills > 0,
		overdue: (a: (typeof accounts)[number]) => a.overdueBills > 0,
		suspended: (a: (typeof accounts)[number]) => a.suspendedAt !== null,
		errors: (a: (typeof accounts)[number]) => a.sendErrors > 0
	}[show];
	return {
		show,
		accounts: accounts.filter(matches),
		deleted: event.url.searchParams.has('deleted')
	};
};

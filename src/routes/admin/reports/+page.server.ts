import { requireAdmin } from '#lib/server/admin.ts';
import { admin } from '#lib/server/data/index.ts';
import type { PageServerLoad } from './$types';

/** Visitors' reports of galleries: open ones first, oldest first. */
export const load: PageServerLoad = async (event) => {
	requireAdmin(event);
	return { reports: await admin.reports() };
};

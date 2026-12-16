import { APP_NAME } from '$app/env/private';
import { requireAdmin } from '#lib/server/admin.ts';
import { admin } from '#lib/server/data/index.ts';
import type { LayoutServerLoad } from './$types';

// Platform admin (step 24). hooks.server.ts has already checked ADMIN_EMAILS; every load and
// action here checks again.
export const load: LayoutServerLoad = async (event) => {
	const adminEmail = requireAdmin(event);
	return { appName: APP_NAME, adminEmail, summary: await admin.summary() };
};

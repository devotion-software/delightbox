import { APP_NAME } from '$app/env/private';
import { forPhotographer } from '#lib/server/data/index.ts';
import type { LayoutServerLoad } from './$types';

// hooks.server.ts has already sent anyone without an account to /signin.
export const load: LayoutServerLoad = async ({ locals }) => {
	const data = forPhotographer(locals.photographerId!);
	const [me, unpaid] = await Promise.all([data.photographer.get(), data.billing.unpaid()]);
	return {
		appName: APP_NAME,
		businessName: me.businessName,
		email: locals.user!.email,
		// Platform admins (ADMIN_EMAILS) get an Admin link in the Account menu.
		isAdmin: locals.isAdmin,
		// Bills Stripe could not take (step 22): a banner on every page until paid.
		unpaidBills: unpaid.length,
		// Suspended by Delightbox (step 24): a banner on every page.
		suspended: me.suspendedAt ? { reason: me.suspendReason ?? '' } : null
	};
};

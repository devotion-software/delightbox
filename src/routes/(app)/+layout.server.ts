import { APP_NAME } from '$app/env/private';
import { billingView } from '#lib/server/billing.ts';
import { forPhotographer } from '#lib/server/data/index.ts';
import type { LayoutServerLoad } from './$types';

// hooks.server.ts has already sent anyone without an account to /signin.
export const load: LayoutServerLoad = async ({ locals }) => {
	const data = forPhotographer(locals.photographerId!);
	const [me, unpaid, ordersWaiting] = await Promise.all([
		data.photographer.get(),
		data.billing.unpaid(),
		data.orders.waitingCount()
	]);
	return {
		appName: APP_NAME,
		businessName: me.businessName,
		email: locals.user!.email,
		// Platform admins (ADMIN_EMAILS) get an Admin link in the Account menu.
		isAdmin: locals.isAdmin,
		// Bills Stripe could not take (step 22): a banner on every page until paid.
		unpaidBills: unpaid.length,
		// Suspended by Delightbox (step 24): a banner on every page.
		suspended: me.suspendedAt ? { reason: me.suspendReason ?? '' } : null,
		// Off: no Orders, Price list or other selling screens (owner, 18 Dec 2026).
		sellingEnabled: me.sellingEnabled,
		// A badge on Orders (owner feedback, 18 Dec 2026).
		ordersWaiting,
		// This month's estimate and storage, in the Account menu. Not awaited: it takes several
		// queries, so it streams in after the page instead of holding up every page.
		usage: billingView(data, { history: false }).then((b) => ({
			estimatePence: b.current.estimatePence,
			storedBytes: b.current.storedBytes
		}))
	};
};

import { forPhotographer } from '#lib/server/data/index.ts';
import { photographerOrderView } from '#lib/server/views.ts';
import type { PageServerLoad } from './$types';

// The photographer's orders (step 29): the board from the dashboard mockup. Actions go
// through /api/v1/me/orders, like the native apps will.

export const load: PageServerLoad = async ({ locals, url }) => {
	const data = forPhotographer(locals.photographerId!);
	const [orders, selling] = await Promise.all([data.orders.list(), data.selling.settings()]);
	return {
		orders: orders.map(photographerOrderView),
		selected: url.searchParams.get('order'),
		hasInstructions: !!selling.paymentInstructions
	};
};

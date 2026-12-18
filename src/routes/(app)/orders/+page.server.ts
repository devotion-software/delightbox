import { forPhotographer } from '#lib/server/data/index.ts';
import { ownerPrintPhotos } from '#lib/server/served-photos.ts';
import { photographerOrderView } from '#lib/server/views.ts';
import type { PageServerLoad } from './$types';

// The photographer's orders (step 29): the board from the dashboard mockup. Actions go
// through /api/v1/me/orders, like the native apps will.

export const load: PageServerLoad = async ({ locals, url }) => {
	const data = forPhotographer(locals.photographerId!);
	const [orders, selling] = await Promise.all([data.orders.list(), data.selling.settings()]);
	const selected = url.searchParams.get('order');
	// Crop previews for the open order's prints (step 34), with links that expire.
	const open = orders.find((o) => o.id === selected);
	const printPhotos = open
		? Object.fromEntries(await ownerPrintPhotos(locals.photographerId!, open))
		: {};
	return {
		// Selling off: the page only says so (owner, 18 Dec 2026).
		orders: selling.sellingEnabled ? orders.map(photographerOrderView) : [],
		selected,
		printPhotos,
		hasInstructions: !!selling.paymentInstructions,
		sellingEnabled: selling.sellingEnabled
	};
};

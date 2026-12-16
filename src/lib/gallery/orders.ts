// Orders this browser has placed in a gallery (step 28), so the gallery can show what was
// bought and link to each order page. Only the private tokens are kept, per gallery.

export type RememberedOrder = { token: string; number: number };

const name = (key: string) => `orders_${key}`;
const MAX = 50;

function store(): Pick<Storage, 'getItem' | 'setItem'> | null {
	try {
		return globalThis.localStorage ?? null;
	} catch {
		return null;
	}
}

export function rememberedOrders(key: string, s = store()): RememberedOrder[] {
	try {
		const list = JSON.parse(s?.getItem(name(key)) ?? '[]') as unknown;
		return Array.isArray(list)
			? list.filter(
					(o: unknown): o is RememberedOrder =>
						typeof o === 'object' &&
						o !== null &&
						typeof (o as RememberedOrder).token === 'string' &&
						typeof (o as RememberedOrder).number === 'number'
				)
			: [];
	} catch {
		return [];
	}
}

export function rememberOrder(key: string, order: RememberedOrder, s = store()) {
	const list = rememberedOrders(key, s).filter((o) => o.token !== order.token);
	try {
		s?.setItem(name(key), JSON.stringify([order, ...list].slice(0, MAX)));
	} catch {
		// Storage full or blocked: the emailed link still works.
	}
}

/** Drops an order the server no longer knows (an unpaid checkout that expired). */
export function forgetOrder(key: string, token: string, s = store()) {
	try {
		s?.setItem(
			name(key),
			JSON.stringify(rememberedOrders(key, s).filter((o) => o.token !== token))
		);
	} catch {
		// Nothing to do.
	}
}

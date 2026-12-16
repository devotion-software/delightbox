import { SvelteMap } from 'svelte/reactivity';
import { forgetOrder, rememberedOrders, type RememberedOrder } from './orders.ts';

// What this browser has bought in a gallery (step 28): the orders it remembers, read from the
// server, so bought photos offer their download instead of the basket.

type OrderReply = {
	order: {
		number: number;
		status: string;
		downloads: { available: boolean; photos: { id: string; href: string }[] } | null;
	};
};

export class Purchases {
	/** Photo ID → its download address, from a paid order. */
	downloads = new SvelteMap<string, string>();
	orders = $state<(RememberedOrder & { status: string })[]>([]);
	#key: string;
	#fetch: typeof fetch;

	constructor(key: string, options: { fetch?: typeof fetch } = {}) {
		this.#key = key;
		this.#fetch = options.fetch ?? ((...args) => fetch(...args));
	}

	has(photoId: string) {
		return this.downloads.has(photoId);
	}

	href(photoId: string) {
		return this.downloads.get(photoId) ?? null;
	}

	/** Reads each remembered order (in the browser, after the page has mounted). */
	async load(remembered: RememberedOrder[] = rememberedOrders(this.#key)) {
		const found: (RememberedOrder & { status: string })[] = [];
		for (const o of remembered) {
			try {
				const res = await this.#fetch(`/api/v1/orders/${o.token}`);
				if (res.status === 404) {
					forgetOrder(this.#key, o.token);
					continue;
				}
				if (!res.ok) continue;
				const { order } = (await res.json()) as OrderReply;
				found.push({ ...o, status: order.status });
				for (const p of order.downloads?.photos ?? []) this.downloads.set(p.id, p.href);
			} catch {
				// Offline: try again on the next visit.
			}
		}
		this.orders = found;
	}
}

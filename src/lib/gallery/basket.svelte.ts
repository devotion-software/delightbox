import { SvelteSet } from 'svelte/reactivity';
import { priceBasket, type AlbumPrices, type BasketQuote } from '../prices.ts';

// A client's basket in one paid gallery (step 27). Clients have no account, so it lives in
// this browser (localStorage), one per gallery. Prices shown come from the album's prices;
// the server prices the basket again (quote, and checkout in step 28).

type Saved = { photoIds: string[]; wholeAlbum: boolean };
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export class Basket {
	photoIds = new SvelteSet<string>();
	wholeAlbum = $state(false);
	/** Set after `refresh` drops photos no longer in the gallery, for a status message. */
	message = $state('');
	#key: string;
	#prices: AlbumPrices;
	#store: Store | null;
	#fetch: typeof fetch;

	constructor(
		key: string,
		prices: AlbumPrices,
		options: { store?: Store | null; fetch?: typeof fetch } = {}
	) {
		this.#key = key;
		this.#prices = prices;
		this.#store = options.store === undefined ? null : options.store;
		this.#fetch = options.fetch ?? ((...args) => fetch(...args));
	}

	get #name() {
		return `basket_${this.#key}`;
	}

	/** Reads the saved basket (in the browser, after the page has mounted). */
	load(store: Store | null = this.#store ?? globalThis.localStorage ?? null) {
		this.#store = store;
		try {
			const saved = JSON.parse(store?.getItem(this.#name) ?? 'null') as Saved | null;
			if (!saved) return;
			this.photoIds.clear();
			for (const id of saved.photoIds ?? []) if (typeof id === 'string') this.photoIds.add(id);
			this.wholeAlbum = saved.wholeAlbum === true && this.#prices.albumPricePence !== null;
		} catch {
			// A damaged entry: start empty.
		}
	}

	#save() {
		try {
			if (this.count === 0) this.#store?.removeItem(this.#name);
			else
				this.#store?.setItem(
					this.#name,
					JSON.stringify({ photoIds: [...this.photoIds], wholeAlbum: this.wholeAlbum })
				);
		} catch {
			// Storage full or blocked: the basket still works until the page closes.
		}
	}

	/** Photos in the basket, or 1 for the whole album. */
	get count() {
		return this.wholeAlbum ? 1 : this.photoIds.size;
	}

	has(id: string) {
		return this.wholeAlbum || this.photoIds.has(id);
	}

	toggle(id: string) {
		if (this.photoIds.has(id)) this.photoIds.delete(id);
		else this.photoIds.add(id);
		this.#save();
	}

	remove(id: string) {
		this.photoIds.delete(id);
		this.#save();
	}

	/** Adds photos (e.g. the client's favourites); returns how many were new. */
	addAll(ids: Iterable<string>) {
		let added = 0;
		for (const id of ids)
			if (!this.photoIds.has(id)) {
				this.photoIds.add(id);
				added++;
			}
		this.#save();
		return added;
	}

	/** The whole album replaces single photos; going back keeps the photos chosen before. */
	setWholeAlbum(on: boolean) {
		this.wholeAlbum = on && this.#prices.albumPricePence !== null;
		this.#save();
	}

	clear() {
		this.photoIds.clear();
		this.wholeAlbum = false;
		this.#save();
	}

	/** Priced here for showing at once, from the album's photos in album order. */
	quote(albumPhotoIds: string[]): BasketQuote {
		return priceBasket(this.#prices, albumPhotoIds, {
			photoIds: [...this.photoIds],
			wholeAlbum: this.wholeAlbum
		});
	}

	/**
	 * Asks the server to price the basket with the album's current prices, drops photos no
	 * longer in the gallery, and returns the quote (null if it could not be reached).
	 */
	async refresh(): Promise<(BasketQuote & { open: boolean }) | null> {
		this.message = '';
		try {
			const res = await this.#fetch(`/api/v1/galleries/${this.#key}/basket/quote`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ photoIds: [...this.photoIds], wholeAlbum: this.wholeAlbum })
			});
			if (!res.ok) return null;
			const quote = (await res.json()) as BasketQuote & { open: boolean };
			if (quote.missing.length) {
				for (const id of quote.missing) this.photoIds.delete(id);
				this.#save();
				this.message =
					quote.missing.length === 1
						? 'A photo in your basket is no longer in this gallery, so it was taken out.'
						: `${quote.missing.length} photos in your basket are no longer in this gallery, so they were taken out.`;
			}
			if (quote.albumUnavailable) this.setWholeAlbum(false);
			return quote;
		} catch {
			return null;
		}
	}
}

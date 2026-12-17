import { SvelteSet } from 'svelte/reactivity';
import { priceBasket, type AlbumPrices, type BasketQuote } from '../prices.ts';
import {
	MAX_PRINT_LINES,
	MAX_QUANTITY,
	pricePrints,
	type PrintLine,
	type PrintQuote,
	type PriceList
} from '../price-list.ts';

// A client's basket in one gallery (step 27): paid downloads, and prints (step 32). Clients
// have no account, so it lives in this browser (localStorage), one per gallery. Prices shown
// come from the album's prices and price list; the server prices the basket again (quote,
// and checkout).

type Saved = { photoIds: string[]; wholeAlbum: boolean; prints?: PrintLine[] };
/** The sizes on sale and postage, as the gallery gives them. */
export type PrintPrices = Pick<PriceList, 'products' | 'postagePence'>;

/** What the server says about the whole basket. */
export type ServerQuote = BasketQuote & {
	open: boolean;
	prints: PrintQuote | null;
	/** Downloads, prints and postage. */
	grandTotalPence: number;
};

const NO_PRICES: AlbumPrices = { photoPricePence: null, albumPricePence: null };

function isLine(v: unknown): v is PrintLine {
	const l = v as PrintLine;
	return (
		typeof l === 'object' &&
		l !== null &&
		typeof l.id === 'string' &&
		typeof l.photoId === 'string' &&
		typeof l.sizeId === 'string' &&
		Number.isInteger(l.quantity) &&
		l.quantity >= 1 &&
		l.quantity <= MAX_QUANTITY &&
		typeof l.crop === 'object' &&
		l.crop !== null &&
		['x', 'y', 'w', 'h'].every((k) => typeof l.crop[k as keyof PrintLine['crop']] === 'number')
	);
}

const lineId = () =>
	globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36)}`;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export class Basket {
	photoIds = new SvelteSet<string>();
	wholeAlbum = $state(false);
	/** Prints (step 32), in the order added. */
	prints = $state<PrintLine[]>([]);
	/** Set after `refresh` drops photos no longer in the gallery, for a status message. */
	message = $state('');
	#key: string;
	#prices: AlbumPrices;
	#printPrices: PrintPrices | null;
	#store: Store | null;
	#fetch: typeof fetch;

	/** Prices are null when downloads are not paid; printPrices null when prints are off. */
	constructor(
		key: string,
		prices: AlbumPrices | null,
		options: { store?: Store | null; fetch?: typeof fetch; printPrices?: PrintPrices | null } = {}
	) {
		this.#key = key;
		this.#prices = prices ?? NO_PRICES;
		this.#printPrices = options.printPrices ?? null;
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
			// Baskets saved before prints (step 32) have none.
			this.prints = this.#printPrices
				? (Array.isArray(saved.prints) ? saved.prints : []).filter(isLine).slice(0, MAX_PRINT_LINES)
				: [];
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
					JSON.stringify({
						photoIds: [...this.photoIds],
						wholeAlbum: this.wholeAlbum,
						prints: this.prints
					} satisfies Saved)
				);
		} catch {
			// Storage full or blocked: the basket still works until the page closes.
		}
	}

	/** Downloads in the basket (1 for the whole album), plus print lines. */
	get count() {
		return (this.wholeAlbum ? 1 : this.photoIds.size) + this.prints.length;
	}

	/** Whether another print line fits. */
	get printsFull() {
		return this.prints.length >= MAX_PRINT_LINES;
	}

	/** Adds a print line; returns it, or null when the basket has as many as it can hold. */
	addPrint(line: Omit<PrintLine, 'id'>): PrintLine | null {
		if (this.printsFull) return null;
		const added = { ...line, id: lineId() };
		this.prints.push(added);
		this.#save();
		return added;
	}

	/** Changes a print line's size, quantity or crop. */
	updatePrint(id: string, change: Partial<Omit<PrintLine, 'id' | 'photoId'>>) {
		const i = this.prints.findIndex((l) => l.id === id);
		if (i < 0) return;
		this.prints[i] = { ...this.prints[i], ...change };
		this.#save();
	}

	removePrint(id: string) {
		this.prints = this.prints.filter((l) => l.id !== id);
		this.#save();
	}

	/** Prints priced here for showing at once; null when the gallery has no prints. */
	printQuote(photos: { id: string; width: number; height: number }[]): PrintQuote | null {
		return this.#printPrices ? pricePrints(this.#printPrices, photos, this.prints) : null;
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
		this.prints = [];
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
	async refresh(): Promise<ServerQuote | null> {
		this.message = '';
		try {
			const res = await this.#fetch(`/api/v1/galleries/${this.#key}/basket/quote`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					photoIds: [...this.photoIds],
					wholeAlbum: this.wholeAlbum,
					...(this.#printPrices ? { prints: this.prints } : {})
				})
			});
			if (!res.ok) return null;
			const quote = (await res.json()) as ServerQuote;
			const messages: string[] = [];
			if (quote.missing.length) {
				for (const id of quote.missing) this.photoIds.delete(id);
				messages.push(
					quote.missing.length === 1
						? 'A photo in your basket is no longer in this gallery, so it was taken out.'
						: `${quote.missing.length} photos in your basket are no longer in this gallery, so they were taken out.`
				);
			}
			const dropped = quote.prints?.dropped ?? [];
			if (dropped.length) {
				const gone = dropped.map((d) => d.id);
				this.prints = this.prints.filter((l) => !gone.includes(l.id));
				messages.push(
					dropped.length === 1
						? 'A print in your basket is no longer offered, so it was taken out.'
						: `${dropped.length} prints in your basket are no longer offered, so they were taken out.`
				);
			}
			if (messages.length) {
				this.#save();
				this.message = messages.join(' ');
			}
			if (quote.albumUnavailable) this.setWholeAlbum(false);
			return quote;
		} catch {
			return null;
		}
	}
}

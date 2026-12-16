// Prices of paid downloads (step 27), shared by the server and the browser. Money is whole
// pence (CLAUDE.md rule 7). The basket is priced here, from the album's current prices.

/** Stripe's lowest card payment in pounds. */
export const MIN_PRICE_PENCE = 30;
export const MAX_PRICE_PENCE = 1_000_000;

export type AlbumPrices = { photoPricePence: number | null; albumPricePence: number | null };

/** Why a set of prices is not accepted, with the field it is about; null when fine. */
export function pricesProblem(
	p: AlbumPrices
): { field: keyof AlbumPrices; message: string } | null {
	for (const field of ['photoPricePence', 'albumPricePence'] as const) {
		const v = p[field];
		if (v !== null && (!Number.isInteger(v) || v < MIN_PRICE_PENCE || v > MAX_PRICE_PENCE))
			return { field, message: 'Prices are from 30p to £10,000' };
	}
	if (p.photoPricePence !== null && p.albumPricePence !== null)
		if (p.albumPricePence <= p.photoPricePence)
			return {
				field: 'albumPricePence',
				message: 'The whole album must cost more than one photo'
			};
	return null;
}

/**
 * "7.50", "£7.50" or "7" → 750 pence; "" → null (no price); anything else → undefined.
 * For forms that take pounds.
 */
export function poundsToPence(text: string): number | null | undefined {
	const t = text.trim().replace(/^£\s*/, '').replace(/,/g, '');
	if (t === '') return null;
	if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return undefined;
	const [whole, part = ''] = t.split('.');
	return Number(whole) * 100 + Number(part.padEnd(2, '0'));
}

/** 750 → "7.50", for a pounds field. */
export const penceToPounds = (pence: number | null) =>
	pence === null ? '' : (pence / 100).toFixed(2);

/** "£7.50", "30p", "£1,250.00": for showing a price. */
export function formatPrice(pence: number) {
	if (pence < 100) return `${pence}p`;
	return `£${(pence / 100).toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export type Basket = { photoIds: string[]; wholeAlbum: boolean };

export type BasketQuote = {
	/** The whole album, or single photos in album order. */
	lines: ({ kind: 'album'; pence: number } | { kind: 'photo'; photoId: string; pence: number })[];
	totalPence: number;
	/** Photos asked for that are no longer in the album (dropped from the quote). */
	missing: string[];
	/** Whole album asked for but it has no price (dropped from the quote). */
	albumUnavailable: boolean;
	/** The whole album would cost less than these single photos. */
	albumCheaper: boolean;
};

/**
 * Prices a basket against the album's photos (in album order) and current prices. Single
 * photos are left out when the whole album is chosen.
 */
export function priceBasket(
	prices: AlbumPrices,
	albumPhotoIds: string[],
	basket: Basket
): BasketQuote {
	const wanted = new Set(basket.photoIds);
	const inAlbum = new Set(albumPhotoIds);
	const missing = [...wanted].filter((id) => !inAlbum.has(id));
	const albumUnavailable = basket.wholeAlbum && prices.albumPricePence === null;
	if (basket.wholeAlbum && prices.albumPricePence !== null)
		return {
			lines: [{ kind: 'album', pence: prices.albumPricePence }],
			totalPence: prices.albumPricePence,
			missing,
			albumUnavailable: false,
			albumCheaper: false
		};
	const each = prices.photoPricePence;
	const lines =
		each === null
			? []
			: albumPhotoIds
					.filter((id) => wanted.has(id))
					.map((photoId) => ({ kind: 'photo' as const, photoId, pence: each }));
	const totalPence = lines.reduce((n, l) => n + l.pence, 0);
	return {
		lines,
		totalPence,
		missing: each === null ? [...wanted] : missing,
		albumUnavailable,
		albumCheaper:
			prices.albumPricePence !== null && lines.length > 1 && totalPence >= prices.albumPricePence
	};
}

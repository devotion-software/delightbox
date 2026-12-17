// The print price list (step 31), shared by the server, the Price list page and the gallery.
// One list per photographer, used by every album with print orders on. Money is whole pence
// (CLAUDE.md rule 7); sizes are whole tenths of an inch or of a centimetre, so A4 is
// 21.0 × 29.7 cm and 10 × 8 in is 100 × 80.

import { z } from 'zod';
import { MAX_PRICE_PENCE, MIN_PRICE_PENCE } from './prices.ts';

export const PRINT_UNITS = ['in', 'cm'] as const;
export type PrintUnit = (typeof PRINT_UNITS)[number];

export const MAX_PRODUCTS = 20;
export const MAX_SIZES_PER_PRODUCT = 30;
/** 0.5 to 300.0 of the unit. */
export const MIN_TENTHS = 5;
export const MAX_TENTHS = 3000;
/** Postage is per order, UK only; £0 means free. */
export const MAX_POSTAGE_PENCE = 100_000;

export type PrintSize = {
	id: string;
	/** Optional name such as "A4"; the measurements are always shown too. */
	label: string;
	unit: PrintUnit;
	widthTenths: number;
	heightTenths: number;
	/** Null: not priced yet, so not on sale. */
	pricePence: number | null;
};
export type PrintProduct = { id: string; name: string; sizes: PrintSize[] };
export type PriceList = { products: PrintProduct[]; postagePence: number };

const tenths = z
	.number()
	.int('Sizes have at most one decimal place')
	.min(MIN_TENTHS, 'Sizes are from 0.5 to 300')
	.max(MAX_TENTHS, 'Sizes are from 0.5 to 300');

/** What a save sends: the whole list in order. Items without an ID are new. */
export const priceListInput = z.strictObject({
	postagePence: z
		.number()
		.int()
		.min(0, 'Postage is from £0 (free) to £1,000')
		.max(MAX_POSTAGE_PENCE, 'Postage is from £0 (free) to £1,000'),
	products: z
		.array(
			z.strictObject({
				id: z.string().optional(),
				name: z
					.string()
					.trim()
					.min(1, 'Name each product')
					.max(80, 'Keep names under 80 characters'),
				sizes: z
					.array(
						z.strictObject({
							id: z.string().optional(),
							label: z.string().trim().max(40, 'Keep size names under 40 characters'),
							unit: z.enum(PRINT_UNITS),
							widthTenths: tenths,
							heightTenths: tenths,
							pricePence: z
								.number()
								.int()
								.min(MIN_PRICE_PENCE, 'Prices are from 30p to £10,000')
								.max(MAX_PRICE_PENCE, 'Prices are from 30p to £10,000')
								.nullable()
						})
					)
					.min(1, 'Add a size to each product, or remove the product')
					.max(MAX_SIZES_PER_PRODUCT, `At most ${MAX_SIZES_PER_PRODUCT} sizes per product`)
			})
		)
		.max(MAX_PRODUCTS, `At most ${MAX_PRODUCTS} products`)
});
export type PriceListInput = z.input<typeof priceListInput>;

/** 100 → "10", 297 → "29.7". */
export const tenthsText = (t: number) => (t % 10 === 0 ? String(t / 10) : (t / 10).toFixed(1));

/** "10.5" → 105; anything that is not a size with at most one decimal → undefined. */
export function textToTenths(text: string): number | undefined {
	const t = text.trim();
	if (!/^\d{1,3}(\.\d)?$/.test(t)) return undefined;
	const [whole, part = '0'] = t.split('.');
	return Number(whole) * 10 + Number(part);
}

/** "10 × 8 in", or "A4 · 21 × 29.7 cm" when it has a name. */
export function sizeText(s: Pick<PrintSize, 'label' | 'unit' | 'widthTenths' | 'heightTenths'>) {
	const measure = `${tenthsText(s.widthTenths)} × ${tenthsText(s.heightTenths)} ${s.unit}`;
	return s.label ? `${s.label} · ${measure}` : measure;
}

/** The size's long side over its short side; crops are this shape either way round. */
export const sizeRatio = (s: Pick<PrintSize, 'widthTenths' | 'heightTenths'>) =>
	Math.max(s.widthTenths, s.heightTenths) / Math.min(s.widthTenths, s.heightTenths);

/** Width and height in inches, for checking print resolution. */
export function sizeInches(s: Pick<PrintSize, 'unit' | 'widthTenths' | 'heightTenths'>) {
	const per = s.unit === 'in' ? 10 : 25.4;
	return { width: s.widthTenths / per, height: s.heightTenths / per };
}

/** Whether the list has anything on sale: a product with a priced size. */
export const hasPricedSize = (list: Pick<PriceList, 'products'>) =>
	list.products.some((p) => p.sizes.some((s) => s.pricePence !== null));

/**
 * What clients may buy: priced sizes only, and products with none left out. The gallery is
 * given this, never sizes that are not on sale.
 */
export function onSale(list: PriceList): PriceList {
	return {
		postagePence: list.postagePence,
		products: list.products
			.map((p) => ({ ...p, sizes: p.sizes.filter((s) => s.pricePence !== null) }))
			.filter((p) => p.sizes.length > 0)
	};
}

/** "Start with common sizes": a Print product with unpriced sizes to fill in. */
export const STARTER_PRODUCT: Omit<PrintProduct, 'id' | 'sizes'> & {
	sizes: Omit<PrintSize, 'id'>[];
} = {
	name: 'Print',
	sizes: [
		{ label: '', unit: 'in', widthTenths: 60, heightTenths: 40, pricePence: null },
		{ label: '', unit: 'in', widthTenths: 70, heightTenths: 50, pricePence: null },
		{ label: '', unit: 'in', widthTenths: 100, heightTenths: 80, pricePence: null },
		{ label: 'A4', unit: 'cm', widthTenths: 297, heightTenths: 210, pricePence: null }
	]
};

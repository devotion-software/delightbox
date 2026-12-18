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

// Choosing prints (step 32): crops, quantities and prices. A crop is a rectangle in fractions
// of the photo as shown (turned the right way up), so it means the same on the preview and
// on the original. Its shape is the print size's, either way round.

export type Crop = { x: number; y: number; w: number; h: number };
export type Orientation = 'landscape' | 'portrait';
type Shape = { width: number; height: number };

export const MAX_PRINT_LINES = 50;
export const MAX_QUANTITY = 20;
/** Below this many pixels per inch, the client is warned the print may look soft. */
export const SOFT_PPI = 150;
/** The smallest crop, as a share of the largest that fits. */
const MIN_ZOOM_SHARE = 0.1;
/** How far a crop's shape may be from its size's (rounding in fractions). */
export const SHAPE_TOLERANCE = 0.01;

/** The crop's width over its height, in pixels, for this size turned this way. */
const cropAspect = (size: Pick<PrintSize, 'widthTenths' | 'heightTenths'>, o: Orientation) =>
	o === 'landscape' ? sizeRatio(size) : 1 / sizeRatio(size);

/** Landscape for photos at least as wide as they are tall. */
export const orientationOf = (photo: Shape): Orientation =>
	photo.width >= photo.height ? 'landscape' : 'portrait';

/** The biggest crop of this shape that fits the photo, centred. */
export function fullCrop(
	photo: Shape,
	size: Pick<PrintSize, 'widthTenths' | 'heightTenths'>,
	o: Orientation
): Crop {
	const a = cropAspect(size, o);
	const photoAspect = photo.width / photo.height;
	const w = photoAspect > a ? a / photoAspect : 1;
	const h = photoAspect > a ? 1 : photoAspect / a;
	return { x: (1 - w) / 2, y: (1 - h) / 2, w, h };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Keeps a crop inside the photo. */
function inside(c: Crop): Crop {
	return { ...c, x: clamp(c.x, 0, 1 - c.w), y: clamp(c.y, 0, 1 - c.h) };
}

/** Moves a crop by fractions of the photo, stopping at its edges. */
export const moveCrop = (c: Crop, dx: number, dy: number) =>
	inside({ ...c, x: c.x + dx, y: c.y + dy });

/**
 * Zooms in (factor > 1) or out around the crop's centre, between the biggest crop that fits
 * (`full`) and a tenth of it.
 */
export function zoomCrop(c: Crop, factor: number, full: Crop): Crop {
	const scale = clamp(c.w / factor, full.w * MIN_ZOOM_SHARE, full.w) / c.w;
	const w = c.w * scale;
	const h = c.h * scale;
	return inside({ x: c.x + (c.w - w) / 2, y: c.y + (c.h - h) / 2, w, h });
}

/** How zoomed in the crop is: 1 at the biggest that fits. */
export const zoomOf = (c: Crop, full: Crop) => full.w / c.w;

/** Pixels per inch the crop gives at this size. */
export function cropPpi(
	photo: Shape,
	c: Crop,
	size: Pick<PrintSize, 'unit' | 'widthTenths' | 'heightTenths'>
) {
	const inches = sizeInches(size);
	const longPixels = Math.max(c.w * photo.width, c.h * photo.height);
	return longPixels / Math.max(inches.width, inches.height);
}

/** Why a crop is not accepted for this photo and size; null when fine. */
export function cropProblem(
	c: Crop,
	photo: Shape,
	size: Pick<PrintSize, 'widthTenths' | 'heightTenths'>
): string | null {
	const e = 1e-6;
	if (![c.x, c.y, c.w, c.h].every(Number.isFinite)) return 'The crop is not a rectangle';
	if (c.x < -e || c.y < -e || c.x + c.w > 1 + e || c.y + c.h > 1 + e)
		return 'The crop goes outside the photo';
	const o: Orientation = c.w * photo.width >= c.h * photo.height ? 'landscape' : 'portrait';
	const full = fullCrop(photo, size, o);
	if (c.w < full.w * MIN_ZOOM_SHARE * (1 - SHAPE_TOLERANCE)) return 'The crop is too small';
	const shape = (c.w * photo.width) / (c.h * photo.height);
	if (Math.abs(shape / cropAspect(size, o) - 1) > SHAPE_TOLERANCE)
		return "The crop is not the print's shape";
	return null;
}

export type PrintLine = {
	/** Made in the browser, to tell lines apart. */
	id: string;
	photoId: string;
	sizeId: string;
	quantity: number;
	crop: Crop;
};

export type PrintQuoteLine = PrintLine & {
	productName: string;
	size: Omit<PrintSize, 'id' | 'pricePence'>;
	unitPence: number;
	pence: number;
};

export type PrintQuote = {
	lines: PrintQuoteLine[];
	/** Once per order with prints; 0 without any. */
	postagePence: number;
	/** The prints and postage. */
	totalPence: number;
	/** Lines left out, and why. */
	dropped: { id: string; reason: 'photo' | 'size' | 'crop' }[];
};

/**
 * Prices print lines against the sizes on sale and the album's photos. Lines whose photo or
 * size has gone, or whose crop does not fit, are left out and listed.
 */
export function pricePrints(
	sale: Pick<PriceList, 'products' | 'postagePence'>,
	photos: ({ id: string } & Shape)[],
	lines: PrintLine[]
): PrintQuote {
	const sizes = new Map(
		sale.products.flatMap((p) =>
			p.sizes
				.filter((s) => s.pricePence !== null)
				.map((s) => [s.id, { productName: p.name, size: s }] as const)
		)
	);
	const byId = new Map(photos.map((p) => [p.id, p]));
	const out: PrintQuoteLine[] = [];
	const dropped: PrintQuote['dropped'] = [];
	for (const line of lines) {
		const photo = byId.get(line.photoId);
		const found = sizes.get(line.sizeId);
		if (!photo) dropped.push({ id: line.id, reason: 'photo' });
		else if (!found) dropped.push({ id: line.id, reason: 'size' });
		else if (cropProblem(line.crop, photo, found.size))
			dropped.push({ id: line.id, reason: 'crop' });
		else {
			const s = found.size;
			const unitPence = s.pricePence!;
			out.push({
				...line,
				productName: found.productName,
				size: {
					label: s.label,
					unit: s.unit,
					widthTenths: s.widthTenths,
					heightTenths: s.heightTenths
				},
				unitPence,
				pence: unitPence * line.quantity
			});
		}
	}
	const subtotal = out.reduce((n, l) => n + l.pence, 0);
	const postagePence = out.length ? sale.postagePence : 0;
	return { lines: out, postagePence, totalPence: subtotal + postagePence, dropped };
}

/** The checks on print lines sent to the server. */
export const printLinesInput = z
	.array(
		z.strictObject({
			id: z.string().min(1).max(40),
			photoId: z.string().regex(/^[0-9a-z]{25}$/),
			sizeId: z.string().regex(/^[0-9a-z]{25}$/),
			quantity: z.number().int().min(1).max(MAX_QUANTITY),
			crop: z.strictObject({ x: z.number(), y: z.number(), w: z.number(), h: z.number() })
		})
	)
	.max(MAX_PRINT_LINES);

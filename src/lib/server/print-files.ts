import sharp from 'sharp';
import { addressLines, asOneLine } from '../orders.ts';
import { formatPrice } from '../prices.ts';
import { sizeText, tenthsText } from '../price-list.ts';
import { shippingOf, type OrderPrintRow, type OrderWithItems } from './data/orders.ts';
import { safeFilename } from './download-name.ts';
import type { MadeFile } from './print-zip.ts';
import { reportError } from './report-error.ts';

// Print files (step 34): each print of an order cut from the clean original at full
// resolution, as the client chose it, for the photographer to print however they like. Made
// as the zip downloads (print-zip.ts); nothing is stored. Pure parts here are unit-tested.

type Shape = { width: number; height: number };
/**
 * What a print needs of its photo: the key of the JPEG to cut from (its print JPEG, or the
 * original) and that file's size as shown.
 */
export type PrintPhoto = Shape & { id: string; originalKey: string };

/** The crop in pixels of the original, turned the right way up. Never outside the photo. */
export function cropPixels(
	p: Pick<OrderPrintRow, 'cropX' | 'cropY' | 'cropW' | 'cropH'>,
	photo: Shape
) {
	const at = (millionths: number, of: number) => Math.round((millionths / 1_000_000) * of);
	const left = Math.min(at(p.cropX, photo.width), photo.width - 1);
	const top = Math.min(at(p.cropY, photo.height), photo.height - 1);
	return {
		left,
		top,
		width: Math.max(1, Math.min(at(p.cropW, photo.width), photo.width - left)),
		height: Math.max(1, Math.min(at(p.cropH, photo.height), photo.height - top))
	};
}

/** Dots per inch so the file opens at the print's size: the long sides matched. */
export function printDpi(
	p: Pick<OrderPrintRow, 'unit' | 'widthTenths' | 'heightTenths'>,
	crop: Shape
) {
	const longTenths = Math.max(p.widthTenths, p.heightTenths);
	const inches = p.unit === 'in' ? longTenths / 10 : longTenths / 10 / 2.54;
	return Math.max(1, Math.round(Math.max(crop.width, crop.height) / inches));
}

/** "01 Lustre print 10x8in ×2 – PR_1.jpg", safe for any file system. */
export function printFileName(index: number, p: OrderPrintRow) {
	const size = `${tenthsText(p.widthTenths)}x${tenthsText(p.heightTenths)}${p.unit}`;
	const label = p.sizeLabel ? ` ${p.sizeLabel}` : '';
	const base = p.filename.replace(/\.[^.]*$/, '');
	const name = `${String(index + 1).padStart(2, '0')} ${p.productName}${label} ${size} ×${p.quantity} – ${base}`;
	return safeFilename(`${name.slice(0, 190)}.jpg`);
}

/** The folder in the zip: "Order 1004 – Bea Buyer". */
export const orderFolder = (o: Pick<OrderWithItems, 'number' | 'buyerName'>) =>
	safeFilename(`Order ${o.number} – ${o.buyerName}`.slice(0, 120));

/** The full-resolution crop as a JPEG: colour profile kept, sized to print, no other metadata. */
export async function renderPrint(original: Uint8Array, p: OrderPrintRow, photo: Shape) {
	const crop = cropPixels(p, photo);
	return (
		sharp(original, { failOn: 'error' })
			.autoOrient()
			.extract(crop)
			.keepIccProfile()
			// A fresh EXIF block first: withDensity alone keeps the camera's, GPS included.
			.withExif({ IFD0: {} })
			.withDensity(printDpi(p, crop))
			.jpeg({ quality: 95, chromaSubsampling: '4:4:4' })
			.toBuffer()
	);
}

/** order.txt: what to print and where to post it, including any file no longer available. */
export function orderSheet(
	o: OrderWithItems,
	studio: string,
	photos: Map<string, Shape>,
	missing: Set<string>
) {
	const shipping = shippingOf(o);
	// Older orders' text may hold line breaks: each value stays on its own line here.
	const one = asOneLine;
	const lines = [
		`${one(studio)}: order #${o.number}`,
		`Album: ${one(o.albumTitle)}`,
		`Buyer: ${one(o.buyerName)} (${one(o.buyerEmail)})`,
		'',
		'Post to:',
		...(shipping ? addressLines(shipping).map((l) => `  ${one(l)}`) : ['  (not given)']),
		'',
		'Prints:'
	];
	o.prints.forEach((p, i) => {
		const photo = photos.get(p.photoId);
		lines.push(
			`${String(i + 1).padStart(2, '0')}. ${p.quantity} × ${one(p.productName)}, ${sizeText({ label: p.sizeLabel, unit: p.unit, widthTenths: p.widthTenths, heightTenths: p.heightTenths })}: ${one(p.filename)} (${formatPrice(p.pricePence)})`
		);
		if (missing.has(p.id) || !photo)
			lines.push(
				'    File not available: the photo was deleted, or it needs a print JPEG (add one in the album).'
			);
		else {
			const c = cropPixels(p, photo);
			lines.push(
				`    Crop: ${c.width} × ${c.height} px from ${c.left}, ${c.top} of ${photo.width} × ${photo.height}, ${printDpi(p, c)} dpi`,
				`    File: ${printFileName(i, p)}`
			);
		}
	});
	lines.push('', `Postage: ${o.postagePence ? formatPrice(o.postagePence) : 'free'}`);
	lines.push(`Order total: ${formatPrice(o.totalPence)}`, '');
	return lines.join('\r\n');
}

/**
 * The zip's files: order.txt first, then each print as it is made. `readOriginal` gives a
 * photo's original (null when gone); `oneAtATime` keeps crops from running side by side.
 */
export async function* printFiles(
	o: OrderWithItems,
	studio: string,
	photos: PrintPhoto[],
	readOriginal: (key: string) => Promise<Uint8Array | null>,
	oneAtATime: <T>(work: () => Promise<T>) => Promise<T> = (work) => work()
): AsyncGenerator<MadeFile> {
	const byId = new Map(photos.map((p) => [p.id, p]));
	const folder = orderFolder(o);
	const now = new Date();
	const missing = new Set(o.prints.filter((p) => !byId.has(p.photoId)).map((p) => p.id));
	yield {
		name: `${folder}/order.txt`,
		data: new TextEncoder().encode(orderSheet(o, studio, byId, missing)),
		modified: now
	};
	// A photo sharp cannot open (too many pixels, or damaged) is listed at the end rather than
	// stopping the zip; a missing original still stops it (storage has lost a file).
	const failed: string[] = [];
	for (const [i, p] of o.prints.entries()) {
		const photo = byId.get(p.photoId);
		if (!photo) continue;
		const made = await oneAtATime(async () => {
			const original = await readOriginal(photo.originalKey);
			if (!original) return null;
			return renderPrint(original, p, photo).catch((error: unknown) => {
				reportError(error, { source: 'print-files', doing: `making print ${p.id}` });
				return 'failed' as const;
			});
		});
		if (!made) throw new Error(`original of print ${p.id} is missing`);
		if (made === 'failed') failed.push(printFileName(i, p));
		else yield { name: `${folder}/${printFileName(i, p)}`, data: made, modified: now };
	}
	if (failed.length)
		yield {
			name: `${folder}/could-not-make.txt`,
			data: new TextEncoder().encode(
				[
					'These prints could not be cut from their originals (the photo may be very large or',
					'damaged). Download the original from the album and crop it yourself:',
					'',
					...failed.map((f) => `  ${f}`),
					''
				].join('\r\n')
			),
			modified: now
		};
}

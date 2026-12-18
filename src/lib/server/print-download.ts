import { apiError } from './auth/access.ts';
import { forPhotographer } from './data/index.ts';
import { attachment } from './download-name.ts';
import { tooManyRequests } from './limits.ts';
import { printFiles, type PrintPhoto } from './print-files.ts';
import { streamZip } from './print-zip.ts';
import { checkLimit } from './rate-limit.ts';
import { storage } from './storage/index.ts';
import { createZipSlots } from './zip-slots.ts';
import { toStream } from './zip.ts';
import { reportError } from './report-error.ts';

// The photographer's "Download print files" (step 34). Cropping a full-size original takes
// memory (up to a 200 MB file and its decoded pixels), so this container crops one file at a
// time, each photographer has one such zip going at once, and the container three.

const slots = createZipSlots(1, 3);
let queue: Promise<unknown> = Promise.resolve();

/** Runs crops one after another across every print zip in this container. */
function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
	const run = queue.then(work, work);
	queue = run.catch(() => {});
	return run;
}

async function readAll(key: string) {
	const stream = await storage.readFrom(key, 0);
	if (!stream) return null;
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of stream) {
		chunks.push(chunk);
		size += chunk.length;
	}
	const all = new Uint8Array(size);
	let at = 0;
	for (const c of chunks) {
		all.set(c, at);
		at += c.length;
	}
	return all;
}

/** The zip of an order's print files, after the owner check in `orders.get`. */
export async function printFilesResponse(photographerId: string, orderId: string) {
	const me = forPhotographer(photographerId);
	const order = await me.orders.get(orderId);
	if (order.prints.length === 0) return apiError(409, 'no_prints');
	const limit = await checkLimit('printFiles', { account: photographerId });
	if (!limit.allowed) return tooManyRequests(limit);
	// Also from a deleted album still in its restore window; purged photos show as unavailable.
	// Cut from the photo's print JPEG when it has one (18 Dec 2026), else from the original.
	// Crops are fractions of the picture, and a print JPEG is the photo's shape, so they fit.
	const photos: PrintPhoto[] = (
		await me.photos.forPrints(
			order.albumId,
			order.prints.map((p) => p.photoId)
		)
	).flatMap((p) =>
		p.printKey && p.printWidth && p.printHeight
			? [{ id: p.id, originalKey: p.printKey, width: p.printWidth, height: p.printHeight }]
			: // Only a JPEG original prints from itself: any other (a video, a raw file) is never
				// read, and the print is listed as unavailable until a print JPEG is added again.
				p.mimeType === 'image/jpeg'
				? [{ id: p.id, originalKey: p.originalKey, width: p.width, height: p.height }]
				: []
	);
	const studio = (await me.photographer.get()).businessName;

	const release = slots.take(photographerId);
	if (!release) return tooManyRequests({ retryAfterSeconds: 60 });
	const files = printFiles(order, studio, photos, readAll, oneAtATime);
	async function* body() {
		try {
			yield* streamZip(files);
		} catch (error) {
			// The photographer sees a download that stopped short, never a broken zip.
			reportError(error, { source: 'print-files', doing: `print zip for order ${order.id}` });
			throw error;
		}
	}
	return new Response(toStream(body(), release), {
		headers: {
			'content-type': 'application/zip',
			'content-disposition': attachment(`order-${order.number}-prints.zip`),
			'x-content-type-options': 'nosniff',
			'cache-control': 'private, no-store',
			'accept-ranges': 'none'
		}
	});
}

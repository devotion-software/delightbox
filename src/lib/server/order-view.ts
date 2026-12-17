import { brandFor } from './branding.ts';
import { forPhotographer, NotFoundError } from './data/index.ts';
import { PAID_STATUSES, type OrderWithItems } from './data/orders.ts';
import { galleryPath } from './gallery-access.ts';
import { orders } from './stripe.ts';
import { orderPrintPhotos } from './served-photos.ts';
import { orderPrintView } from './views.ts';
import { shippingOf } from './data/orders.ts';
import { trackingHref } from '../orders.ts';

// What a buyer sees of their order (step 28): never the photographer's IDs, Stripe IDs or the
// buyer details beyond their own name and email.

export async function orderView(order: OrderWithItems, token: string) {
	const me = forPhotographer(order.photographerId);
	const [studio, settings, album, photos, printPhotos] = await Promise.all([
		me.photographer.get(),
		me.selling.settings(),
		me.albums.get(order.albumId).catch((e: unknown) => {
			if (e instanceof NotFoundError) return null;
			throw e;
		}),
		orders.photosFor(order),
		orderPrintPhotos(order)
	]);
	const paid = PAID_STATUSES.includes(order.status);
	const base = `/api/v1/orders/${token}`;
	return {
		number: order.number,
		status: order.status,
		payment: order.payment,
		album: order.albumTitle,
		buyer: { name: order.buyerName, email: order.buyerEmail },
		studio: { name: studio.businessName, brand: brandFor(studio, '') },
		totalPence: order.totalPence,
		items: order.items.map((i) => ({
			kind: i.kind,
			photoId: i.photoId,
			filename: i.filename,
			pricePence: i.pricePence
		})),
		wholeAlbum: order.items.some((i) => i.kind === 'album'),
		/** Prints (step 33), each with a preview of its crop while the album is open. */
		prints: order.prints.map((p) => ({
			...orderPrintView(p),
			photo: printPhotos.get(p.photoId) ?? null
		})),
		postagePence: order.postagePence,
		/** Where the prints go; null until known (online: once paid). */
		shipping: shippingOf(order),
		/** Sent prints (step 34): a tracking number, and its https link if it is one. */
		tracking: order.tracking,
		trackingHref: trackingHref(order.tracking),
		statusChangedAt: order.statusChangedAt,
		placedAt: order.createdAt,
		paidAt: order.paidAt,
		/** How to pay the photographer, while the order waits for payment. */
		paymentInstructions:
			order.status === 'awaiting_payment' ? settings.paymentInstructions || null : null,
		/** Paid: the files, while the album is still online. Null for prints only. */
		downloads:
			paid && order.items.length
				? {
						available: photos.length > 0,
						photos: photos.map((p) => ({
							id: p.id,
							filename: p.filename,
							bytes: p.originalBytes,
							href: `${base}/photos/${p.id}/download`
						})),
						zipHref: photos.length > 1 ? `${base}/zip` : null
					}
				: null,
		galleryPath:
			album && album.status === 'published'
				? galleryPath(studio.slug, album.slug, album.urlKey)
				: null
	};
}

export type OrderView = Awaited<ReturnType<typeof orderView>>;

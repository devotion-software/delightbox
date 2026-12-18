import { fontMap } from './branding.ts';
import { clientOrders, forPhotographer, type PhotographerData } from './data/index.ts';
import type { OrderWithItems } from './data/orders.ts';
import type { PublicPortfolio } from './data/portfolio.ts';
import type { Gallery } from './gallery-access.ts';
import { canPrint } from '../files.ts';
import { createPhotoLinks, inAlbumOrder, type Viewer } from './photo-links.ts';
import { printSaleOf, saleOf } from './selling.ts';
import { storage } from './storage/index.ts';
import { sellerGateway } from './stripe.ts';
import { clientPhotoView, galleryView, photoView } from './views.ts';

// Photos with links, for the photographer's pages and API and for client galleries. Each
// caller has already passed its access check (see photo-links.ts).

const photoLinks = createPhotoLinks(storage);

/** Photos per page of the client gallery API. */
export const GALLERY_PAGE_SIZE = 200;

/** A client of this gallery: watermarked copies only, when it has a watermark (rule 3). */
const clientViewer = (gallery: Gallery) =>
	({ kind: 'client', watermarkVersion: gallery.watermarkVersion }) as const;

/**
 * The owner's photos with links. photos.list fails for anyone but the owner. The editor's
 * preview passes its own viewer, to show watermarked copies where they are ready.
 */
export async function ownerPhotos(
	data: PhotographerData,
	albumId: string,
	viewer: Viewer = { kind: 'owner' }
) {
	const { photos, expiresAt } = await photoLinks.links(viewer, await data.photos.list(albumId));
	return {
		photos: photos.map((p) => photoView(p.photo, p)),
		linksExpireAt: expiresAt
	};
}

/** A thumbnail link for each album's cover (dashboard cards). */
export async function coverThumbs(data: PhotographerData, coverIds: string[]) {
	return photoLinks.thumbs({ kind: 'owner' }, await data.photos.thumbKeys(coverIds));
}

/**
 * Cover links for a public portfolio (18 Dec 2026). Each album is already checked as shown
 * (data/portfolio.ts findPortfolio). Rule 3: a watermarked album's cover is its watermarked copy,
 * or the waiting image until that is made.
 */
export async function portfolioCovers(albums: PublicPortfolio['albums']) {
	const covers = await Promise.all(
		albums.map(async (a) =>
			a.cover
				? (
						await photoLinks.links({ kind: 'client', watermarkVersion: a.watermarkVersion }, [
							a.cover
						])
					).photos[0]
				: null
		)
	);
	return new Map(
		albums.map((a, i) => [
			a.id,
			covers[i]?.thumbUrl && covers[i]?.previewUrl
				? { thumbUrl: covers[i].thumbUrl, previewUrl: covers[i].previewUrl }
				: null
		])
	);
}

/** Everything a client gallery needs except the photos: album, studio, folders, cover. */
export async function clientGallery(gallery: Gallery, urlKey: string) {
	const data = forPhotographer(gallery.photographerId);
	const [folders, photos, fonts, priceList] = await Promise.all([
		data.folders.list(gallery.albumId),
		data.photos.list(gallery.albumId),
		data.fonts.forRefs([gallery.design.fonts.heading, gallery.design.fonts.body]),
		gallery.printOrdersEnabled ? data.priceList.get() : null
	]);
	const coverRow = photos.find((p) => p.id === gallery.coverPhotoId);
	const cover = coverRow
		? (await photoLinks.links(clientViewer(gallery), [coverRow])).photos[0]
		: null;
	return galleryView(gallery, urlKey, {
		folders: folders.filter((f) => f.photoCount > 0),
		photoCount: photos.length,
		cover:
			cover?.thumbUrl && cover.previewUrl
				? { thumbUrl: cover.thumbUrl, previewUrl: cover.previewUrl }
				: null,
		fonts: fontMap(fonts),
		sale: saleOf(gallery, sellerGateway !== null),
		prints: printSaleOf(gallery, priceList, sellerGateway !== null)
	});
}

/**
 * One page of a client gallery's photos in album order, with links. `cursor` is the opaque
 * value from the previous page's `nextCursor`.
 */
export async function clientPhotos(
	gallery: Gallery,
	cursor: string | null,
	pageSize = GALLERY_PAGE_SIZE
) {
	const start = cursor === null ? 0 : Number.parseInt(cursor, 36);
	if (!Number.isSafeInteger(start) || start < 0) return null;
	const data = forPhotographer(gallery.photographerId);
	const [folders, photos] = await Promise.all([
		data.folders.list(gallery.albumId),
		data.photos.list(gallery.albumId)
	]);
	const ordered = inAlbumOrder(
		photos,
		folders.map((f) => f.id)
	);
	const page = ordered.slice(start, start + pageSize);
	const { photos: withLinks, expiresAt } = await photoLinks.links(clientViewer(gallery), page);
	const next = start + pageSize;
	return {
		photos: withLinks.map((p) => clientPhotoView(p.photo, p)),
		nextCursor: next < ordered.length ? next.toString(36) : null,
		linksExpireAt: expiresAt
	};
}

/** Every page of a client gallery's photos (the gallery page loads them all at once). */
export async function allClientPhotos(gallery: Gallery) {
	const photos: ReturnType<typeof clientPhotoView>[] = [];
	let cursor: string | null = null;
	let linksExpireAt: Date | null = null;
	do {
		const page: NonNullable<Awaited<ReturnType<typeof clientPhotos>>> = (await clientPhotos(
			gallery,
			cursor
		))!;
		photos.push(...page.photos);
		if (!linksExpireAt || page.linksExpireAt < linksExpireAt) linksExpireAt = page.linksExpireAt;
		cursor = page.nextCursor;
	} while (cursor);
	return { photos, linksExpireAt };
}

/** A client gallery's downloadable photo IDs in album order (pricing a basket, step 27). */
export async function clientPhotoIds(gallery: Gallery) {
	return (await clientPhotoShapes(gallery)).filter((p) => p.downloadable).map((p) => p.id);
}

/**
 * The gallery's photos in album order with their sizes (for checking print crops, step 32) and
 * whether each can be downloaded and printed (18 Dec 2026).
 */
export async function clientPhotoShapes(gallery: Gallery) {
	const data = forPhotographer(gallery.photographerId);
	const [folders, photos] = await Promise.all([
		data.folders.list(gallery.albumId),
		data.photos.list(gallery.albumId)
	]);
	return inAlbumOrder(
		photos,
		folders.map((f) => f.id)
	).map((p) => ({
		id: p.id,
		width: p.width,
		height: p.height,
		downloadable: p.downloadable,
		printable: canPrint(p)
	}));
}

/** The gallery's prints for clients (step 32): sizes on sale and postage; null when off. */
export async function clientPrintSale(gallery: Gallery) {
	if (!gallery.printOrdersEnabled) return null;
	const list = await forPhotographer(gallery.photographerId).priceList.get();
	return printSaleOf(gallery, list, sellerGateway !== null);
}

/**
 * Crop previews for an order's prints (step 33): the album's client copies, watermarked
 * where it has a watermark (rule 3), while the album is still open. Keyed by photo ID.
 */
export async function orderPrintPhotos(order: OrderWithItems) {
	const found = new Map<string, { thumbUrl: string; width: number; height: number }>();
	if (!order.prints.length || !(await clientOrders.albumOpen(order))) return found;
	const data = forPhotographer(order.photographerId);
	const album = await data.albums.get(order.albumId);
	const watermarkVersion = album.watermarkId
		? (await data.watermarks.get(album.watermarkId)).version
		: null;
	const wanted = new Set(order.prints.map((p) => p.photoId));
	const rows = (await data.photos.list(order.albumId)).filter((p) => wanted.has(p.id));
	const { photos } = await photoLinks.links({ kind: 'client', watermarkVersion }, rows);
	for (const p of photos)
		if (p.thumbUrl)
			found.set(p.photo.id, { thumbUrl: p.thumbUrl, width: p.photo.width, height: p.photo.height });
	return found;
}

/**
 * Crop previews of an order's prints for its photographer (step 34): their own clean
 * thumbnails, while the photos exist. Keyed by photo ID.
 */
export async function ownerPrintPhotos(photographerId: string, order: OrderWithItems) {
	const found = new Map<string, { thumbUrl: string; width: number; height: number }>();
	if (!order.prints.length) return found;
	const mine = await forPhotographer(photographerId).photos.forPrints(
		order.albumId,
		order.prints.map((p) => p.photoId)
	);
	const links = await photoLinks.thumbs(
		{ kind: 'owner' },
		mine.filter((p) => p.hasPreview)
	);
	for (const p of mine) {
		const thumbUrl = links.get(p.id);
		if (thumbUrl) found.set(p.id, { thumbUrl, width: p.width, height: p.height });
	}
	return found;
}

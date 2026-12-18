import { deletedForGoodAt, expiryDay } from '../expiry.ts';
import { canPrint, needsPrintJpeg } from '../files.ts';
import { albumRemoves } from '../metadata/kinds.ts';
import type { UploadedFonts } from '../design/fonts.ts';
import { logoView } from './branding.ts';
import { galleryPath, type Gallery } from './gallery-access.ts';
import { RESTORE_WINDOW_DAYS } from './data/context.ts';
import type { PhotographerData } from './data/layer.ts';
import { shippingOf, type OrderPrintRow, type OrderWithItems } from './data/orders.ts';
import type { printSaleOf } from './selling.ts';

// What the API and pages may show of an album or folder. Picked field by field, so secrets
// added to the table (PIN and password hashes, invite tokens) can never leak by accident.

type AlbumRow = Awaited<ReturnType<PhotographerData['albums']['get']>>;
type FolderRow = Awaited<ReturnType<PhotographerData['folders']['list']>>[number];

const DAY = 86_400_000;

export function albumView(a: AlbumRow & { photoCount?: number; totalBytes?: number }) {
	return {
		id: a.id,
		title: a.title,
		slug: a.slug,
		status: a.status,
		shootDate: a.shootDate,
		coverPhotoId: a.coverPhotoId,
		coverFocalX: a.coverFocalX,
		coverFocalY: a.coverFocalY,
		keepLocation: a.keepLocation,
		/** The kinds of metadata removed from files at upload (17 Dec 2026). */
		metadataRemove: albumRemoves(a),
		design: a.design,
		favouritesEnabled: a.favouritesEnabled,
		downloadMode: a.downloadMode,
		/** Paid downloads (step 27), in pence; null when not set. */
		photoPricePence: a.photoPricePence,
		albumPricePence: a.albumPricePence,
		printOrdersEnabled: a.printOrdersEnabled,
		accessMode: a.accessMode,
		/** The album's watermark, or null (step 19). */
		watermarkId: a.watermarkId,
		/** The last UK day the gallery opens, or null (step 20). */
		expiresOn: a.expiresAt ? expiryDay(a.expiresAt) : null,
		/** When it stops opening (the end of expiresOn, UK time). */
		expiresAt: a.expiresAt,
		/** Once expired: when it is deleted for good. */
		deletesAt: a.expiresAt ? deletedForGoodAt(a.expiresAt) : null,
		/** Removed by Delightbox (step 24): the gallery does not open, and why. */
		takenDown: a.takenDownAt ? { at: a.takenDownAt, reason: a.takedownReason ?? '' } : null,
		publishedAt: a.publishedAt,
		photoCount: a.photoCount ?? 0,
		totalBytes: a.totalBytes ?? 0,
		createdAt: a.createdAt,
		updatedAt: a.updatedAt
	};
}

export function deletedAlbumView(a: AlbumRow) {
	return {
		id: a.id,
		title: a.title,
		deletedAt: a.deletedAt!,
		restoreUntil: new Date(a.deletedAt!.getTime() + RESTORE_WINDOW_DAYS * DAY)
	};
}

export function folderView(
	f: FolderRow | (Omit<FolderRow, 'photoCount'> & { photoCount?: number })
) {
	return { id: f.id, name: f.name, position: f.position, photoCount: f.photoCount ?? 0 };
}

type PresetRow = Awaited<ReturnType<PhotographerData['presets']['list']>>[number];

export function presetView(p: PresetRow) {
	return { id: p.id, name: p.name, design: p.design, createdAt: p.createdAt };
}

export type AlbumView = ReturnType<typeof albumView>;
export type PresetView = ReturnType<typeof presetView>;
export type DeletedAlbumView = ReturnType<typeof deletedAlbumView>;
export type FolderView = ReturnType<typeof folderView>;

type PhotoRow = Awaited<ReturnType<PhotographerData['photos']['list']>>[number];

/** Viewing links; both null for a file without a preview (shown as a tile). */
type Links = { thumbUrl: string | null; previewUrl: string | null };

/** A photo for its owner, with viewing links that expire (CLAUDE.md rule 2). */
export function photoView(p: PhotoRow, links: Links) {
	return {
		id: p.id,
		folderId: p.folderId,
		position: p.position,
		filename: p.filename,
		/** The original's type, read from its bytes; application/octet-stream if unknown. */
		mimeType: p.mimeType,
		hasPreview: p.hasPreview,
		width: p.width,
		height: p.height,
		originalBytes: p.originalBytes,
		takenAt: p.takenAt,
		createdAt: p.createdAt,
		/** Per-file selling (18 Dec 2026): can be downloaded (free or bought, as the album says). */
		downloadable: p.downloadable,
		/** The photographer allows prints of it. */
		printable: p.printable,
		/** Whether clients can order prints of it now: allowed, and a JPEG to print from. */
		canPrint: canPrint(p),
		/** Allowed, but a print JPEG is needed first. */
		needsPrintJpeg: needsPrintJpeg(p),
		/** The print JPEG, if any: its size as shown, and bytes (counted towards storage). */
		printJpeg:
			p.printKey && p.printWidth && p.printHeight
				? { width: p.printWidth, height: p.printHeight, bytes: p.printBytes ?? 0 }
				: null,
		...links
	};
}

type PendingRow = Awaited<ReturnType<PhotographerData['uploads']['listPending']>>[number];

export function pendingUploadView({ photo, upload }: PendingRow) {
	return {
		photoId: photo.id,
		filename: photo.filename,
		originalBytes: photo.originalBytes,
		fingerprint: upload.fingerprint,
		folderId: photo.folderId,
		startedAt: upload.createdAt
	};
}

/**
 * A photo as a client sees it: no sizes, dates or upload details, and links only to the
 * copies photo-links.ts allows clients.
 */
export function clientPhotoView(
	p: Pick<
		PhotoRow,
		| 'id'
		| 'folderId'
		| 'filename'
		| 'width'
		| 'height'
		| 'originalBytes'
		| 'mimeType'
		| 'hasPreview'
		| 'downloadable'
		| 'printable'
		| 'printKey'
	>,
	links: Links & { waiting?: boolean }
) {
	return {
		id: p.id,
		folderId: p.folderId,
		/** The watermarked copy is still being made; the links show a placeholder (step 19). */
		waiting: links.waiting ?? false,
		/** False: a file shown as a tile with its name and type; the links are null. */
		hasPreview: p.hasPreview,
		/** Whether it can be downloaded or bought (18 Dec 2026); false: view only. */
		downloadable: p.downloadable,
		/** Whether prints can be ordered of it. */
		printable: canPrint(p),
		filename: p.filename,
		// A file without a preview has no size; galleries lay it out as a square tile.
		width: p.hasPreview ? p.width : 1,
		height: p.hasPreview ? p.height : 1,
		/** The original's size, shown beside zip downloads (step 18). */
		bytes: p.originalBytes,
		thumbUrl: links.thumbUrl,
		previewUrl: links.previewUrl
	};
}

type PrintSale = ReturnType<typeof printSaleOf>;

/** A client gallery: never access secrets, IDs of the photographer or internal settings. */
export function galleryView(
	g: Gallery,
	urlKey: string,
	extra: {
		folders: { id: string; name: string }[];
		photoCount: number;
		cover: { thumbUrl: string; previewUrl: string } | null;
		fonts?: UploadedFonts;
		/** Paid downloads (step 27): prices and whether buying is open; null when not paid. */
		sale?: {
			photoPricePence: number;
			albumPricePence: number | null;
			open: boolean;
			online: boolean;
		} | null;
		/** Print orders (step 31): sizes on sale and postage; null when off or nothing priced. */
		prints?: PrintSale | null;
	}
) {
	return {
		key: urlKey,
		path: galleryPath(g.studioSlug, g.slug, urlKey),
		title: g.title,
		shootDate: g.shootDate,
		studio: {
			name: g.businessName,
			slug: g.studioSlug,
			brandColour: g.brandColour,
			logo: logoView(g)
		},
		design: g.design,
		fonts: extra.fonts ?? {},
		cover: extra.cover && {
			photoId: g.coverPhotoId,
			focalX: g.coverFocalX,
			focalY: g.coverFocalY,
			...extra.cover
		},
		folders: extra.folders.map((f) => ({ id: f.id, name: f.name })),
		photoCount: extra.photoCount,
		// Shown to clients; what they do arrives in Phase 2 (downloads, favourites) and 5 (prints).
		options: {
			favourites: g.favouritesEnabled,
			downloads: g.downloadMode,
			printOrders: g.printOrdersEnabled
		},
		sale: extra.sale ?? null,
		prints: extra.prints ?? null
	};
}

export type GalleryView = ReturnType<typeof galleryView>;
export type ClientPhotoView = ReturnType<typeof clientPhotoView>;

/** A print in an order (step 33), as the buyer and the photographer see it. */
export function orderPrintView(p: OrderPrintRow) {
	return {
		id: p.id,
		photoId: p.photoId,
		filename: p.filename,
		productName: p.productName,
		size: {
			label: p.sizeLabel,
			unit: p.unit,
			widthTenths: p.widthTenths,
			heightTenths: p.heightTenths
		},
		quantity: p.quantity,
		unitPence: p.unitPence,
		pricePence: p.pricePence,
		/** Fractions of the photo as shown. */
		crop: {
			x: p.cropX / 1_000_000,
			y: p.cropY / 1_000_000,
			w: p.cropW / 1_000_000,
			h: p.cropH / 1_000_000
		}
	};
}

/**
 * An order as its photographer sees it (step 29): never the token hash or Stripe's session.
 * The payment's ID is shown, to find it in their Stripe Dashboard.
 */
export function photographerOrderView(o: OrderWithItems) {
	return {
		id: o.id,
		number: o.number,
		status: o.status,
		payment: o.payment,
		albumId: o.albumId,
		album: o.albumTitle,
		buyer: { name: o.buyerName, email: o.buyerEmail },
		totalPence: o.totalPence,
		refundedPence: o.refundedPence,
		items: o.items.map((i) => ({
			kind: i.kind,
			photoId: i.photoId,
			filename: i.filename,
			pricePence: i.pricePence
		})),
		wholeAlbum: o.items.some((i) => i.kind === 'album'),
		prints: o.prints.map(orderPrintView),
		printCopies: o.printCopies,
		postagePence: o.postagePence,
		/** Where to post the prints; null until known (online: once paid). */
		shipping: shippingOf(o),
		/** A tracking number or https link, once sent (step 34). */
		tracking: o.tracking,
		stripePaymentIntentId: o.stripePaymentIntentId,
		placedAt: o.createdAt,
		paidAt: o.paidAt,
		refundedAt: o.refundedAt,
		statusChangedAt: o.statusChangedAt
	};
}

export type PhotographerOrderView = ReturnType<typeof photographerOrderView>;

/** An album category (18 Dec 2026), with how many live albums are in it. */
export const categoryView = (c: { id: string; name: string; albumCount?: number }) => ({
	id: c.id,
	name: c.name,
	albumCount: c.albumCount ?? 0
});

/** The photographer's portfolio (18 Dec 2026). `address` is where it is (or will be) public. */
export const portfolioView = (
	p: {
		enabled: boolean;
		settings: import('../portfolio/schema.ts').PortfolioSettings;
		albumIds: string[];
	},
	studioSlug: string
) => ({
	enabled: p.enabled,
	address: `/${studioSlug}`,
	settings: p.settings,
	albumIds: p.albumIds
});

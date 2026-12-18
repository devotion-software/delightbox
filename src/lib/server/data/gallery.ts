import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Context } from './context.ts';
import { album, photographer, sellerAccount, uploadedFont, watermark } from './schema.ts';

const urlKey = z.string().regex(/^[0-9a-z]{8}$/);

/**
 * Client side: find a published, live gallery by the key in its address. Not scoped to a
 * photographer, because clients have no account. Returns only what the gallery page needs,
 * never access secrets. Whether this visitor may open it is decided in gallery-access.ts.
 */
export async function findGalleryByKey(ctx: Context, key: string) {
	if (!urlKey.safeParse(key).success) return null;
	const [row] = await ctx.db
		.select({
			albumId: album.id,
			photographerId: album.photographerId,
			title: album.title,
			slug: album.slug,
			shootDate: album.shootDate,
			design: album.design,
			coverPhotoId: album.coverPhotoId,
			coverFocalX: album.coverFocalX,
			coverFocalY: album.coverFocalY,
			accessMode: album.accessMode,
			accessVersion: album.accessVersion,
			favouritesEnabled: album.favouritesEnabled,
			downloadMode: album.downloadMode,
			printOrdersEnabled: album.printOrdersEnabled,
			// Paid downloads (step 27): prices, and what decides whether buying is open now.
			photoPricePence: album.photoPricePence,
			albumPricePence: album.albumPricePence,
			onlinePayment: photographer.onlinePayment,
			hasPaymentInstructions: sql<boolean>`${photographer.paymentInstructions} is not null`.mapWith(
				Boolean
			),
			sellerStatus: sellerAccount.status,
			expiresAt: album.expiresAt,
			// Clients see only copies made with this version (step 19). Null: no watermark.
			watermarkVersion: watermark.version,
			studioSlug: photographer.slug,
			businessName: photographer.businessName,
			brandColour: photographer.brandColour,
			logoKey: photographer.logoKey,
			logoWidth: photographer.logoWidth,
			logoHeight: photographer.logoHeight,
			iconKey: photographer.iconKey,
			sellingEnabled: photographer.sellingEnabled
		})
		.from(album)
		.innerJoin(photographer, eq(photographer.id, album.photographerId))
		.leftJoin(sellerAccount, eq(sellerAccount.photographerId, album.photographerId))
		.leftJoin(
			watermark,
			and(eq(watermark.id, album.watermarkId), eq(watermark.photographerId, album.photographerId))
		)
		.where(
			and(
				eq(album.urlKey, key),
				eq(album.status, 'published'),
				isNull(album.deletedAt),
				// Taken down or account suspended by an admin (step 24): it simply does not open,
				// the same as an address that never existed.
				isNull(album.takenDownAt),
				isNull(photographer.suspendedAt)
			)
		);
	if (!row) return null;
	if (row.expiresAt && row.expiresAt <= ctx.now()) return null;
	// Selling turned off for the account (18 Dec 2026): every client path sees a plain gallery.
	// Paid downloads become view-only and print orders off; the album keeps its own settings
	// for when selling is turned back on. Orders already paid are reached by their own links.
	if (!row.sellingEnabled)
		return {
			...row,
			downloadMode: row.downloadMode === 'paid' ? ('off' as const) : row.downloadMode,
			printOrdersEnabled: false
		};
	return row;
}

/**
 * Logos are public (shown in emails opened days later), and so are gallery icons (browser tabs).
 * Only a current logo or icon is served.
 */
export async function isCurrentLogo(ctx: Context, key: string) {
	const [row] = await ctx.db
		.select({ id: photographer.id })
		.from(photographer)
		.where(or(eq(photographer.logoKey, key), eq(photographer.iconKey, key)));
	return !!row;
}

/** The public brand route: is this stored file someone's uploaded font? */
export async function isCurrentFont(ctx: Context, key: string) {
	const [row] = await ctx.db
		.select({ format: uploadedFont.format })
		.from(uploadedFont)
		.where(eq(uploadedFont.objectKey, key));
	return !!row;
}

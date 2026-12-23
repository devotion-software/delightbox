import type { Context } from './context.ts';
import { accessFunctions } from './access.ts';
import { accountExport } from './export.ts';
import { apiKeyFunctions, findApiKey } from './api-keys.ts';
import { albumFunctions } from './albums.ts';
import { clientAccessFunctions } from './client-access.ts';
import { categoryFunctions } from './categories.ts';
import { findPortfolio, portfolioFunctions } from './portfolio.ts';
import { folderFunctions } from './folders.ts';
import { importFunctions } from './imports.ts';
import { galleryEmailFunctions } from './gallery-emails.ts';
import { findGalleryByKey, isCurrentFont, isCurrentLogo } from './gallery.ts';
import { fontFunctions } from './fonts.ts';
import { clientFavouriteFunctions, favouriteFunctions } from './favourites.ts';
import { createPhotographer, photographerFunctions } from './photographer.ts';
import { photoFunctions } from './photos.ts';
import { presetFunctions } from './presets.ts';
import { purgeFunctions } from './purge.ts';
import { deletionFunctions } from './deletion.ts';
import { sellerAccountFunctions, sellingFunctions } from './selling.ts';
import { priceListFunctions } from './price-list.ts';
import { printJpegFunctions } from './print-jpegs.ts';
import { clientOrderFunctions, orderFunctions } from './orders.ts';
import { emailOutboxFunctions } from './email-outbox.ts';
import { rateLimitFunctions } from './rate-limit.ts';
import { signupFunctions } from './signup.ts';
import { uploadFunctions } from './uploads.ts';
import { housekeepingFunctions } from './housekeeping.ts';
import { usageFunctions } from './usage.ts';
import { adminFunctions, contentReportFunctions } from './admin.ts';
import { billingFunctions, stripeEventFunctions, stripeRecordFunctions } from './billing.ts';
import { watermarkFunctions } from './watermarks.ts';

const ID = /^[0-9a-z]{25}$/;

/**
 * The data layer (CLAUDE.md rule 1). Photographer data is reachable only through
 * forPhotographer(id); every function it returns is limited to that photographer.
 * The other entry points are deliberately unscoped and say why.
 */
export function createDataLayer(ctx: Context) {
	return {
		forPhotographer: (photographerId: string) => {
			if (!ID.test(photographerId)) throw new Error('forPhotographer needs a photographer ID');
			return {
				photographer: photographerFunctions(ctx, photographerId),
				albums: albumFunctions(ctx, photographerId),
				access: accessFunctions(ctx, photographerId),
				galleryEmails: galleryEmailFunctions(ctx, photographerId),
				folders: folderFunctions(ctx, photographerId),
				imports: importFunctions(ctx, photographerId),
				categories: categoryFunctions(ctx, photographerId),
				portfolio: portfolioFunctions(ctx, photographerId),
				photos: photoFunctions(ctx, photographerId),
				uploads: uploadFunctions(ctx, photographerId),
				printJpegs: printJpegFunctions(ctx, photographerId),
				presets: presetFunctions(ctx, photographerId),
				fonts: fontFunctions(ctx, photographerId),
				favourites: favouriteFunctions(ctx, photographerId),
				watermarks: watermarkFunctions(ctx, photographerId),
				usage: usageFunctions(ctx, photographerId),
				billing: billingFunctions(ctx, photographerId),
				purge: purgeFunctions(ctx, photographerId),
				deletion: deletionFunctions(ctx, photographerId),
				selling: sellingFunctions(ctx, photographerId),
				priceList: priceListFunctions(ctx, photographerId),
				orders: orderFunctions(ctx, photographerId),
				apiKeys: apiKeyFunctions(ctx, photographerId),
				/** Everything for the account export (22 Dec 2026), without secrets. */
				accountExport: accountExport(ctx, photographerId)
			};
		},

		/** Sign-up (step 6): creates the tenant, so there is no photographer to scope to yet. */
		createPhotographer: (input: { businessName: string; userId?: string }) =>
			createPhotographer(ctx, input),

		/**
		 * Stripe billing (step 22): the monthly run and webhooks. Unscoped because a webhook names
		 * a Stripe object, not a photographer; see data/billing.ts.
		 */
		stripeRecords: stripeRecordFunctions(ctx),
		stripeEvents: stripeEventFunctions(ctx),
		/**
		 * Selling (step 26): Stripe's events about photographers' own Stripe accounts. Unscoped
		 * because an event names a Stripe account; see data/selling.ts.
		 */
		sellerAccounts: sellerAccountFunctions(ctx),

		/**
		 * The platform admin (step 24). Unscoped by design: only /admin uses it, after the
		 * signed-in email is checked against ADMIN_EMAILS. Every change is logged.
		 */
		admin: adminFunctions(ctx),

		/** Visitors reporting a gallery (step 24): no account, so unscoped. */
		contentReports: contentReportFunctions(ctx),

		/** Clients (no account) opening a gallery by the key in its address. Read-only. */
		findGalleryByKey: (key: string) => findGalleryByKey(ctx, key),

		/** Visitors opening a portfolio at /{studio} (18 Dec 2026). Read-only. */
		findPortfolio: (slug: string, ownerId: string | null) => findPortfolio(ctx, slug, ownerId),

		/**
		 * Whose API key this is (22 Dec 2026). Unscoped: like a session, it is how the photographer
		 * ID is found. Used only by src/lib/server/api-keys.ts.
		 */
		findApiKey: (tokenHash: string) => findApiKey(ctx, tokenHash),

		/** The public logo route: is this stored file someone's current logo? Read-only. */
		isCurrentLogo: (key: string) => isCurrentLogo(ctx, key),

		/** The public brand route: is this stored file an uploaded font? Read-only. */
		isCurrentFont: (key: string) => isCurrentFont(ctx, key),

		/**
		 * Clients unlocking an album (step 13): sessions, emailed codes, private links. Unscoped
		 * because clients have no account; each call starts from an album the server found.
		 */
		clientAccess: clientAccessFunctions(ctx),

		/**
		 * Clients' favourites (step 16). Unscoped for the same reason: each call starts from an
		 * album the server found and the visitor's confirmed email or cookie token.
		 */
		clientFavourites: clientFavouriteFunctions(ctx),

		/**
		 * Clients' orders (step 28). Unscoped because buyers have no account: an order is placed
		 * from a gallery the server found, then reached by its private link's hashed token or by
		 * Stripe's Checkout session (verified webhook). See data/orders.ts.
		 */
		clientOrders: clientOrderFunctions(ctx),

		/**
		 * Sign-up and the link from a signed-in user to their photographer. Unscoped: it is how
		 * the photographer ID is found in the first place (from the session, never the request).
		 */
		signup: signupFunctions(ctx),

		/**
		 * Background tasks (step 8b): finds work across all photographers and returns IDs only;
		 * changes then go through forPhotographer(id).
		 */
		housekeeping: housekeepingFunctions(ctx),

		/** System tables, not owned by any photographer. */
		rateLimits: rateLimitFunctions(ctx),
		emailOutbox: emailOutboxFunctions(ctx)
	};
}

export type DataLayer = ReturnType<typeof createDataLayer>;
export type PhotographerData = ReturnType<DataLayer['forPhotographer']>;

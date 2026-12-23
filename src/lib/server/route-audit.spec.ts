import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { accessFor } from './auth/access.ts';
import { RESERVED_SLUGS } from './slugs.ts';

// Phase 1 audit (CLAUDE.md rules 1-4). Every server route is listed here with who may use it.
// The test fails when a route is added without a decision, and checks each decision:
//   photographer: sign-in is required (hooks.server.ts), and data is read only through
//                 forPhotographer(locals.photographerId!) or dataFor(event), never the
//                 unscoped entry points.
//   client:       public, but every request goes through the gallery access check.
//   public:       anyone; the reason is written down.
//   admin:        platform admins (step 24): hooks.server.ts checks ADMIN_EMAILS for /admin,
//                 and every load and action calls requireAdmin(event) again.

type Kind = 'photographer' | 'client' | 'order' | 'public' | 'admin';
const ROUTES: Record<string, { kind: Kind; why?: string }> = {
	// Photographer pages
	'(app)/+layout.server.ts': { kind: 'photographer' },
	'(app)/account/branding/+page.server.ts': { kind: 'photographer' },
	'(app)/account/portfolio/+page.server.ts': { kind: 'photographer' },
	'(app)/account/billing/+page.server.ts': { kind: 'photographer' },
	'(app)/account/delete/+page.server.ts': { kind: 'photographer' },
	'(app)/account/security/+page.server.ts': { kind: 'photographer' },
	'(app)/albums/[id]/+page.server.ts': { kind: 'photographer' },
	'(app)/account/export/+page.server.ts': { kind: 'photographer' },
	'(app)/account/api-keys/+page.server.ts': { kind: 'photographer' },
	'api/v1/me/api-keys/+server.ts': { kind: 'photographer' },
	'api/v1/me/api-keys/[id]/+server.ts': { kind: 'photographer' },
	'api/v1/me/export/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/export/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/photos/[photoId]/original/+server.ts': { kind: 'photographer' },
	'+page.server.ts': { kind: 'public', why: 'Home page: the app name, and whether signed in' },
	'(legal)/+layout.server.ts': { kind: 'public', why: 'The app name for the policy pages' },
	'(app)/dashboard/+page.server.ts': { kind: 'photographer' },
	'(app)/albums/import/+page.server.ts': { kind: 'photographer' },
	'(editor)/albums/[id]/design/+page.server.ts': { kind: 'photographer' },
	'(editor)/albums/[id]/preview/+page.server.ts': { kind: 'photographer' },
	'(auth)/welcome/passkey/+page.server.ts': { kind: 'photographer' },

	// Photographer API
	'api/v1/albums/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/access/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/cover/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/design/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/favourites/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/favourites/[listId]/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/favourites/[listId]/export/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/folders/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/folders/[folderId]/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/folders/order/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/invite-link/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/invites/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/invites/[inviteId]/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/photos/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/photos/delete/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/photos/place/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/publish/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/restore/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/send/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/sent/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/unpublish/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/uploads/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/uploads/[photoId]/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/uploads/[photoId]/complete/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/uploads/[photoId]/parts/+server.ts': { kind: 'photographer' },
	'api/v1/albums/deleted/+server.ts': { kind: 'photographer' },
	'api/v1/fonts/+server.ts': { kind: 'photographer' },
	'api/v1/fonts/[id]/+server.ts': { kind: 'photographer' },
	'api/v1/fonts/[id]/usage/+server.ts': { kind: 'photographer' },
	'api/v1/watermarks/+server.ts': { kind: 'photographer' },
	'api/v1/me/billing/+server.ts': { kind: 'photographer' },
	'api/v1/me/billing/preview/+server.ts': { kind: 'photographer' },
	'api/v1/me/billing/card/+server.ts': { kind: 'photographer' },
	'api/v1/me/deletion/+server.ts': { kind: 'photographer' },
	'api/v1/me/selling/+server.ts': { kind: 'photographer' },
	'api/v1/me/selling/connect/+server.ts': { kind: 'photographer' },
	'api/v1/me/selling/refresh/+server.ts': { kind: 'photographer' },
	'(app)/account/selling/+page.server.ts': { kind: 'photographer' },
	'api/v1/me/price-list/+server.ts': { kind: 'photographer' },
	'(app)/account/price-list/+page.server.ts': { kind: 'photographer' },
	'api/v1/watermarks/[id]/+server.ts': { kind: 'photographer' },
	'api/v1/watermarks/sample/+server.ts': { kind: 'photographer' },
	'api/v1/me/+server.ts': { kind: 'photographer' },
	'api/v1/me/branding/+server.ts': { kind: 'photographer' },
	'api/v1/me/email-wording/+server.ts': { kind: 'photographer' },
	'api/v1/me/uploads/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/photos/selling/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/photos/[photoId]/print-jpeg/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/photos/[photoId]/print-jpeg/complete/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/photos/[photoId]/print-jpeg/cancel/+server.ts': { kind: 'photographer' },
	'(app)/account/uploads/+page.server.ts': { kind: 'photographer' },
	'api/v1/me/logo/+server.ts': { kind: 'photographer' },
	'api/v1/me/icon/+server.ts': { kind: 'photographer' },
	'api/v1/imports/+server.ts': { kind: 'photographer' },
	'api/v1/categories/+server.ts': { kind: 'photographer' },
	'api/v1/me/portfolio/+server.ts': { kind: 'photographer' },
	'api/v1/me/portfolio/albums/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/portfolio/+server.ts': { kind: 'photographer' },
	'api/v1/categories/[id]/+server.ts': { kind: 'photographer' },
	'api/v1/albums/[id]/categories/+server.ts': { kind: 'photographer' },
	'api/v1/presets/+server.ts': { kind: 'photographer' },
	'api/v1/presets/[id]/+server.ts': { kind: 'photographer' },

	// Clients opening galleries: the access check runs on every request.
	'[studio]/+page.server.ts': {
		kind: 'public',
		why: 'Public portfolio: shows only albums the photographer listed and that open by their address (findPortfolio); covers through expiring links; off is a 404'
	},
	'[studio]/[album=galleryAddress]/+page.server.ts': { kind: 'client' },
	'api/v1/galleries/[key]/+server.ts': { kind: 'client' },
	'api/v1/galleries/[key]/photos/+server.ts': { kind: 'client' },
	'api/v1/galleries/[key]/photos/[photoId]/download/+server.ts': { kind: 'client' },
	'api/v1/galleries/[key]/zip/+server.ts': { kind: 'client' },
	'api/v1/galleries/[key]/unlock/+server.ts': { kind: 'client' },
	'api/v1/galleries/[key]/code/+server.ts': { kind: 'client' },
	'api/v1/galleries/[key]/code/verify/+server.ts': { kind: 'client' },
	'api/v1/galleries/[key]/basket/quote/+server.ts': { kind: 'client' },
	'api/v1/galleries/[key]/orders/+server.ts': { kind: 'client' },
	'api/v1/orders/[token]/+server.ts': { kind: 'order' },
	'api/v1/me/orders/+server.ts': { kind: 'photographer' },
	'api/v1/me/orders/[id]/+server.ts': { kind: 'photographer' },
	'api/v1/me/orders/[id]/mark-paid/+server.ts': { kind: 'photographer' },
	'api/v1/me/orders/[id]/cancel/+server.ts': { kind: 'photographer' },
	'api/v1/me/orders/[id]/refund/+server.ts': { kind: 'photographer' },
	'api/v1/me/orders/[id]/link/+server.ts': { kind: 'photographer' },
	'api/v1/me/orders/[id]/start/+server.ts': { kind: 'photographer' },
	'api/v1/me/orders/[id]/send/+server.ts': { kind: 'photographer' },
	'api/v1/me/orders/[id]/print-files/+server.ts': { kind: 'photographer' },
	'(app)/orders/+page.server.ts': { kind: 'photographer' },
	'api/v1/orders/[token]/photos/[photoId]/download/+server.ts': { kind: 'order' },
	'api/v1/orders/[token]/zip/+server.ts': { kind: 'order' },
	'orders/[token]/+page.server.ts': { kind: 'order' },
	'api/v1/galleries/[key]/favourites/+server.ts': { kind: 'client' },
	'api/v1/galleries/[key]/favourites/[photoId]/+server.ts': { kind: 'client' },
	'i/[token]/+server.ts': { kind: 'client' },

	// Public
	'+layout.server.ts': { kind: 'public', why: 'reads the theme cookie only' },
	'(auth)/+layout.server.ts': { kind: 'public', why: 'sign-in pages: app name and theme' },
	'(auth)/signin/+page.server.ts': { kind: 'public', why: 'redirects signed-in users' },
	'(auth)/signup/+page.server.ts': { kind: 'public', why: 'sign-up with an invite code' },
	'api/v1/signup/+server.ts': { kind: 'public', why: 'invite guesses are rate-limited' },
	'api/v1/health/+server.ts': { kind: 'public', why: 'deploy health check' },
	'report/[key]/+page.server.ts': {
		kind: 'public',
		why: 'anyone with a gallery address may report it (rate-limited); shows the studio name only'
	},
	'admin/+layout.server.ts': { kind: 'admin' },
	'admin/+page.server.ts': { kind: 'admin' },
	'admin/accounts/[id]/+page.server.ts': { kind: 'admin' },
	'admin/reports/+page.server.ts': { kind: 'admin' },
	'admin/reports/[id]/+page.server.ts': { kind: 'admin' },
	'admin/invites/+page.server.ts': { kind: 'admin' },
	'api/stripe/webhook/+server.ts': {
		kind: 'public',
		why: 'Stripe calls it; the Stripe-Signature header is verified first'
	},
	'api/stripe/connect-webhook/+server.ts': {
		kind: 'public',
		why: "Stripe calls it with payments on photographers' accounts; the signature is verified first"
	},
	'api/stripe/account-events/+server.ts': {
		kind: 'public',
		why: 'Stripe calls it with account events; the signature is verified first'
	},
	'api/v1/openapi.json/+server.ts': { kind: 'public', why: 'the API document' },
	'api/v1/debug/client-ip/+server.ts': { kind: 'public', why: 'off unless DEBUG_CLIENT_IP=1' },
	'brand/[photographer]/[file]/+server.ts': {
		kind: 'public',
		why: 'current logos and fonts only (docs/DECISIONS.md, steps 14 and 15)'
	},
	'signout/+page.server.ts': { kind: 'public', why: 'ends the current session' },
	'theme/+page.server.ts': { kind: 'public', why: 'sets the theme cookie' }
};

const ROOT = 'src/routes';
const SERVER_FILE = /^\+(server|page\.server|layout\.server)\.ts$/;

function serverFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return serverFiles(path);
		return SERVER_FILE.test(name) ? [relative(ROOT, path).split(sep).join('/')] : [];
	});
}

/** The URL a route file answers, with a sample value for each parameter. */
const urlOf = (file: string) =>
	'/' +
	file
		.split('/')
		.slice(0, -1)
		.filter((part) => !/^\(.*\)$/.test(part))
		.map((part) => (part.startsWith('[') ? 'abcdefghijklmnopqrstuvwxy' : part))
		.join('/');

const source = (file: string) => readFileSync(join(ROOT, file), 'utf8');
const UNSCOPED =
	/\b(findGalleryByKey|clientAccess|housekeeping|signup|emailOutbox|rateLimits|createPhotographer|isCurrentLogo|isCurrentFont|findApiKey|stripeRecords|stripeEvents|sellerAccounts|clientOrders|admin|contentReports)\b/;

describe('route audit', () => {
	const files = serverFiles(ROOT).sort();

	it('every server route has a decision about who may use it', () => {
		expect(files.filter((f) => !ROUTES[f])).toEqual([]);
		expect(Object.keys(ROUTES).filter((f) => !files.includes(f))).toEqual([]);
	});

	it('photographer routes need sign-in and read only the signed-in photographer’s data', () => {
		for (const file of files.filter((f) => ROUTES[f]?.kind === 'photographer')) {
			// A layout's pages are each checked themselves.
			const url = urlOf(file);
			if (!file.endsWith('+layout.server.ts'))
				expect(accessFor(url), `${file} (${url}) must require sign-in`).not.toBe('public');
			const code = source(file);
			expect(code, `${file} uses an unscoped data entry point`).not.toMatch(UNSCOPED);
			for (const call of code.match(/forPhotographer\([^)]*\)/g) ?? [])
				expect(call, `${file}: ${call}`).toBe('forPhotographer(locals.photographerId!)');
		}
	});

	it('client routes go through the gallery access check', () => {
		for (const file of files.filter((f) => ROUTES[f]?.kind === 'client')) {
			expect(accessFor(urlOf(file)), file).toBe('public');
			expect(source(file), `${file} must check access`).toMatch(
				// gallery-api.ts (accessFor, withGallery) and client-unlock.ts (rate-limited guesses).
				/\b(accessFor\(event|withGallery\(event|unlockWithSecret\(event|requestCode\(event|verifyCode\(event|startSession\(event)/
			);
		}
	});

	it('order routes go through the private link check', () => {
		for (const file of files.filter((f) => ROUTES[f]?.kind === 'order')) {
			expect(accessFor(urlOf(file)), file).toBe('public');
			const code = source(file);
			expect(code, `${file} must check the order link`).toMatch(/\b(withOrder|orderFor)\(event/);
			expect(code, `${file} uses an unscoped data entry point`).not.toMatch(UNSCOPED);
		}
	});

	it('admin routes are admin-only, and every load and action checks again', () => {
		for (const file of files.filter((f) => ROUTES[f]?.kind === 'admin')) {
			expect(accessFor(urlOf(file)), file).toBe('admin');
			const code = source(file);
			const handlers = (code.match(/async \(event\)/g) ?? []).length;
			const checks = (code.match(/requireAdmin\(event\)/g) ?? []).length;
			expect(handlers, `${file} has no handlers`).toBeGreaterThan(0);
			expect(checks, `${file}: each load and action must call requireAdmin(event)`).toBe(handlers);
		}
	});

	it('no studio address can take over one of the app’s own top-level paths', () => {
		const top = new Set(
			files
				.map((f) => urlOf(f).split('/')[1])
				.filter((segment) => segment && segment !== 'abcdefghijklmnopqrstuvwxy')
		);
		expect([...top].filter((segment) => !RESERVED_SLUGS.has(segment))).toEqual([]);
	});

	it('public routes say why they are public', () => {
		for (const file of files.filter((f) => ROUTES[f]?.kind === 'public')) {
			expect(ROUTES[file].why, file).toBeTruthy();
			expect(accessFor(urlOf(file)), file).toBe('public');
		}
	});
});

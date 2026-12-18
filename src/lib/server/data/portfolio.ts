import { and, asc, eq, gt, inArray, isNotNull, isNull, notInArray, or } from 'drizzle-orm';
import { z } from 'zod';
import { STARTING_POINTS, startingDesign } from '../../design/starting-points.ts';
import {
	defaultPortfolio,
	lookFromDesign,
	portfolioSettingsSchema,
	type PortfolioSettings
} from '../../portfolio/schema.ts';
import { requireAlbum } from './albums.ts';
import { lockPhotographer } from './billing.ts';
import { owned, type Context, type Executor } from './context.ts';
import { ConflictError, InvalidInputError, NotFoundError, parseInput } from './errors.ts';
import {
	album,
	albumCategory,
	albumCategoryLink,
	designPreset,
	photo,
	photographer,
	watermark
} from './schema.ts';

// Public portfolio (owner, 18 Dec 2026): settings, and which albums show in what order.
// Invite-only albums can never be listed: their normal address does not open them. The public
// page (gallery.ts) checks again, so an album turned invite-only mid-request still never shows.

export const INVITE_MODES = ['invite_emails', 'invite_link'] as const;
export const MAX_PORTFOLIO_ALBUMS = 500;

const updateInput = z
	.strictObject({
		enabled: z.boolean().optional(),
		settings: z.unknown().optional(),
		/** Replace the look (colours, fonts, layout) with a starting point's or a preset's. */
		startFrom: z
			.union([
				z.strictObject({ startingPoint: z.enum(STARTING_POINTS) }),
				z.strictObject({ presetId: z.string() })
			])
			.optional()
	})
	.refine((v) => !(v.settings !== undefined && v.startFrom), {
		message: 'Send settings or startFrom, not both'
	});

/** For the public page: albums whose normal address opens them. */
export const notInviteOnly = () => notInArray(album.accessMode, [...INVITE_MODES]);

/** Whether the album may go on the portfolio, with the reason it may not. */
function listable(a: { accessMode: string; takenDownAt: Date | null }) {
	if ((INVITE_MODES as readonly string[]).includes(a.accessMode))
		return 'Invite-only albums cannot go on your portfolio: their address does not open them.';
	if (a.takenDownAt) return 'This album was taken down and cannot be shown.';
	return null;
}

/** Listed albums in order, closing any gaps. */
async function writeOrder(tx: Executor, photographerId: string, ids: string[]) {
	await tx
		.update(album)
		.set({ portfolioPosition: null })
		.where(
			and(
				owned(album, photographerId),
				isNotNull(album.portfolioPosition),
				ids.length ? notInArray(album.id, ids) : undefined
			)
		);
	for (const [position, id] of ids.entries())
		await tx
			.update(album)
			.set({ portfolioPosition: position })
			.where(and(eq(album.id, id), owned(album, photographerId)));
}

export function portfolioFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;

	/** Listed album IDs in order, including ones not shown right now (drafts, deleted). */
	async function listedIds(exec: Executor) {
		const rows = await exec
			.select({ id: album.id })
			.from(album)
			.where(and(owned(album, photographerId), isNotNull(album.portfolioPosition)))
			.orderBy(asc(album.portfolioPosition), asc(album.id));
		return rows.map((r) => r.id);
	}

	async function settingsOf(exec: Executor) {
		const [row] = await exec
			.select({ enabled: photographer.portfolioEnabled, settings: photographer.portfolio })
			.from(photographer)
			.where(eq(photographer.id, photographerId));
		if (!row) throw new NotFoundError('Photographer');
		return { enabled: row.enabled, settings: row.settings ?? defaultPortfolio() };
	}

	return {
		/** On or off, the settings, and the listed albums in order (live albums only). */
		async get() {
			const [{ enabled, settings }, albums] = await Promise.all([
				settingsOf(db),
				db
					.select({ id: album.id })
					.from(album)
					.where(
						and(
							owned(album, photographerId),
							isNotNull(album.portfolioPosition),
							isNull(album.deletedAt)
						)
					)
					.orderBy(asc(album.portfolioPosition), asc(album.id))
			]);
			return { enabled, settings, albumIds: albums.map((a) => a.id) };
		},

		async update(input: z.input<typeof updateInput>) {
			const v = parseInput(updateInput, input);
			await db.transaction(async (tx) => {
				await lockPhotographer(tx, photographerId);
				const current = await settingsOf(tx);
				let settings: PortfolioSettings | undefined;
				if (v.settings !== undefined) settings = parseInput(portfolioSettingsSchema, v.settings);
				else if (v.startFrom) {
					let design;
					if ('presetId' in v.startFrom) {
						const [preset] = await tx
							.select({ design: designPreset.design })
							.from(designPreset)
							.where(
								and(eq(designPreset.id, v.startFrom.presetId), owned(designPreset, photographerId))
							);
						if (!preset) throw new NotFoundError('Preset');
						design = preset.design;
					} else design = startingDesign(v.startFrom.startingPoint);
					settings = { ...current.settings, ...lookFromDesign(design) };
				}
				const changes: Partial<typeof photographer.$inferInsert> = {};
				if (settings) changes.portfolio = settings;
				if (v.enabled !== undefined) changes.portfolioEnabled = v.enabled;
				if (Object.keys(changes).length)
					await tx.update(photographer).set(changes).where(eq(photographer.id, photographerId));
			});
			return this.get();
		},

		/**
		 * Exactly these albums, in this order. Each must be this photographer's, not deleted,
		 * not invite-only and not taken down. Drafts may be listed: they show once published.
		 */
		async setAlbums(albumIds: string[]) {
			const ids = parseInput(z.array(z.string()).max(MAX_PORTFOLIO_ALBUMS), albumIds);
			if (new Set(ids).size !== ids.length)
				throw new InvalidInputError('An album is listed twice', [
					{ path: ['albumIds'], message: 'An album is listed twice' }
				]);
			await db.transaction(async (tx) => {
				await lockPhotographer(tx, photographerId);
				if (ids.length) {
					const rows = await tx
						.select({ id: album.id, accessMode: album.accessMode, takenDownAt: album.takenDownAt })
						.from(album)
						.where(
							and(owned(album, photographerId), isNull(album.deletedAt), inArray(album.id, ids))
						)
						.for('update');
					if (rows.length !== ids.length) throw new NotFoundError('Album');
					for (const r of rows) {
						const why = listable(r);
						if (why) throw new ConflictError('not_listable', why);
					}
				}
				// Albums in Recently deleted keep their place (after the live ones) for a restore.
				const deleted = await tx
					.select({ id: album.id })
					.from(album)
					.where(
						and(
							owned(album, photographerId),
							isNotNull(album.portfolioPosition),
							isNotNull(album.deletedAt)
						)
					)
					.orderBy(asc(album.portfolioPosition), asc(album.id));
				await writeOrder(tx, photographerId, [...ids, ...deleted.map((r) => r.id)]);
			});
			return this.get();
		},

		/** For an album's own switch: on puts it at the end, off takes it off. */
		async setListed(albumId: string, listed: boolean) {
			await db.transaction(async (tx) => {
				await lockPhotographer(tx, photographerId);
				const a = await requireAlbum(tx, photographerId, albumId);
				const ids = await listedIds(tx);
				if (listed) {
					const why = listable(a);
					if (why) throw new ConflictError('not_listable', why);
					if (!ids.includes(albumId)) ids.push(albumId);
				} else if (ids.includes(albumId)) ids.splice(ids.indexOf(albumId), 1);
				else return;
				await writeOrder(tx, photographerId, ids);
			});
		},

		/** Whether this album is listed (for its page). */
		async isListed(albumId: string) {
			const a = await requireAlbum(db, photographerId, albumId);
			return a.portfolioPosition !== null && listable(a) === null;
		}
	};
}

const studioSlug = z
	.string()
	.regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
	.min(3)
	.max(60);

/**
 * Visitors: the portfolio at /{studio}. Not scoped to a photographer, because visitors have no
 * account. Null when there is none to show: no such studio, suspended, or switched off (unless
 * `ownerId` is that photographer, previewing their own). Albums shown are listed, published,
 * live, not expired or taken down, and not invite-only. Their access checks still apply when
 * opened. Returns no access secrets.
 */
export async function findPortfolio(ctx: Context, slug: string, ownerId: string | null) {
	if (!studioSlug.safeParse(slug).success) return null;
	const [studio] = await ctx.db
		.select({
			id: photographer.id,
			slug: photographer.slug,
			businessName: photographer.businessName,
			brandColour: photographer.brandColour,
			logoKey: photographer.logoKey,
			logoWidth: photographer.logoWidth,
			logoHeight: photographer.logoHeight,
			iconKey: photographer.iconKey,
			enabled: photographer.portfolioEnabled,
			settings: photographer.portfolio
		})
		.from(photographer)
		.where(and(eq(photographer.slug, slug), isNull(photographer.suspendedAt)));
	if (!studio) return null;
	const isOwner = ownerId === studio.id;
	if (!studio.enabled && !isOwner) return null;

	const now = ctx.now();
	const rows = await ctx.db
		.select({
			id: album.id,
			title: album.title,
			slug: album.slug,
			urlKey: album.urlKey,
			shootDate: album.shootDate,
			accessMode: album.accessMode,
			coverFocalX: album.coverFocalX,
			coverFocalY: album.coverFocalY,
			// Rule 3: a watermarked album's cover is shown watermarked.
			watermarkVersion: watermark.version,
			cover: {
				id: photo.id,
				hasPreview: photo.hasPreview,
				thumbKey: photo.thumbKey,
				previewKey: photo.previewKey,
				watermarkVersion: photo.watermarkVersion,
				watermarkPreviewKey: photo.watermarkPreviewKey,
				watermarkThumbKey: photo.watermarkThumbKey
			}
		})
		.from(album)
		.leftJoin(
			watermark,
			and(eq(watermark.id, album.watermarkId), eq(watermark.photographerId, album.photographerId))
		)
		.leftJoin(
			photo,
			and(
				eq(photo.id, album.coverPhotoId),
				eq(photo.photographerId, album.photographerId),
				eq(photo.albumId, album.id),
				eq(photo.uploadStatus, 'ready'),
				eq(photo.hasPreview, true)
			)
		)
		.where(
			and(
				eq(album.photographerId, studio.id),
				isNotNull(album.portfolioPosition),
				eq(album.status, 'published'),
				isNull(album.deletedAt),
				isNull(album.takenDownAt),
				notInviteOnly(),
				or(isNull(album.expiresAt), gt(album.expiresAt, now))
			)
		)
		.orderBy(asc(album.portfolioPosition), asc(album.id));

	const settings = studio.settings ?? defaultPortfolio();
	let categories: { id: string; name: string; albumIds: string[] }[] = [];
	if (settings.showCategories && rows.length) {
		const links = await ctx.db
			.select({
				id: albumCategory.id,
				name: albumCategory.name,
				albumId: albumCategoryLink.albumId
			})
			.from(albumCategoryLink)
			.innerJoin(
				albumCategory,
				and(
					eq(albumCategory.id, albumCategoryLink.categoryId),
					eq(albumCategory.photographerId, studio.id)
				)
			)
			.where(
				and(
					eq(albumCategoryLink.photographerId, studio.id),
					inArray(
						albumCategoryLink.albumId,
						rows.map((r) => r.id)
					)
				)
			)
			.orderBy(asc(albumCategory.name), asc(albumCategory.id));
		const byId = new Map<string, { id: string; name: string; albumIds: string[] }>();
		for (const l of links) {
			const c = byId.get(l.id) ?? { id: l.id, name: l.name, albumIds: [] };
			c.albumIds.push(l.albumId);
			byId.set(l.id, c);
		}
		categories = [...byId.values()];
	}

	return {
		studio: { ...studio, settings },
		isOwner,
		albums: rows.map(({ cover, ...r }) => ({ ...r, cover: cover?.id ? cover : null })),
		categories
	};
}

export type PublicPortfolio = NonNullable<Awaited<ReturnType<typeof findPortfolio>>>;

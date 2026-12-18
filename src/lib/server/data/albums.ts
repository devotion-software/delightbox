import { and, desc, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { galleryDesignSchema, type GalleryDesign } from '../../design/schema.ts';
import {
	STARTING_POINTS,
	startingDesign,
	DEFAULT_STARTING_POINT
} from '../../design/starting-points.ts';
import { newId, newUrlKey } from '../ids.ts';
import { slugify } from '../slugs.ts';
import { owned, restoreCutoff, type Context, type Executor } from './context.ts';
import { expiresAtFor, ukToday } from '../../expiry.ts';
import {
	ConflictError,
	ER_DUP_ENTRY,
	InvalidInputError,
	NotFoundError,
	dbErrno,
	parseInput
} from './errors.ts';
import { MAX_PRICE_PENCE, MIN_PRICE_PENCE, pricesProblem } from '../../prices.ts';
import { accountRemoves, albumRemoves, ordered, type MetadataKind } from '../../metadata/kinds.ts';
import { album, designPreset, metadataKindsSchema, photo, photographer } from './schema.ts';
import { requireWatermark } from './watermarks.ts';
import { storedBytesSum } from './stored-bytes.ts';

const title = z.string().trim().min(1).max(200);
const shootDate = z.iso.date().nullable();
const id = z.string().regex(/^[0-9a-z]{25}$/);

const createInput = z.strictObject({
	title,
	shootDate: shootDate.optional(),
	startingPoint: z.enum(STARTING_POINTS).optional(),
	presetId: id.optional()
});

const updateInput = z.strictObject({
	title: title.optional(),
	shootDate: shootDate.optional(),
	favouritesEnabled: z.boolean().optional(),
	downloadMode: z.enum(['free', 'paid', 'off']).optional(),
	/** Paid downloads (step 27): each photo, and optionally the whole album; null for none. */
	photoPricePence: z.number().int().min(MIN_PRICE_PENCE).max(MAX_PRICE_PENCE).nullable().optional(),
	albumPricePence: z.number().int().min(MIN_PRICE_PENCE).max(MAX_PRICE_PENCE).nullable().optional(),
	printOrdersEnabled: z.boolean().optional(),
	/** Older form of metadataRemove: true keeps location, false removes it. */
	keepLocation: z.boolean().optional(),
	/** The kinds of metadata removed from files at upload (17 Dec 2026). */
	metadataRemove: metadataKindsSchema.optional(),
	/** One of this photographer's watermarks, or null for none (step 19). */
	watermarkId: id.nullable().optional(),
	/** The last UK day the gallery opens, or null for never (step 20). */
	expiresOn: z.iso.date().nullable().optional()
});

const coverInput = z.strictObject({
	/** Omitted: keep the cover and change only the focal point. */
	photoId: id.nullable().optional(),
	focalX: z.number().int().min(0).max(100).optional(),
	focalY: z.number().int().min(0).max(100).optional()
});

const albumSlug = (t: string) => slugify(t, 80, 'album');

/**
 * Loads a live (not deleted) album owned by this photographer, or throws NotFound.
 * Folder and photo functions call this first, so a deleted album is read-only to them.
 */
export async function requireAlbum(exec: Executor, photographerId: string, albumId: string) {
	const [row] = await exec
		.select()
		.from(album)
		.where(and(eq(album.id, albumId), owned(album, photographerId), isNull(album.deletedAt)));
	if (!row) throw new NotFoundError('Album');
	return row;
}

/**
 * Makes a draft album. Takes an executor so imports can make one inside their transaction.
 * `extra` sets what albums made elsewhere need: an import's key, and the metadata choice made
 * for the whole import.
 */
export async function createAlbum(
	exec: Executor,
	photographerId: string,
	input: z.input<typeof createInput>,
	extra: { importKey?: string; metadataRemove?: MetadataKind[] } = {}
) {
	const values = parseInput(createInput, input);
	let design: GalleryDesign;
	if (values.presetId) {
		const [preset] = await exec
			.select({ design: designPreset.design })
			.from(designPreset)
			.where(and(eq(designPreset.id, values.presetId), owned(designPreset, photographerId)));
		if (!preset) throw new NotFoundError('Preset');
		design = preset.design;
	} else {
		design = startingDesign(values.startingPoint ?? DEFAULT_STARTING_POINT);
	}

	// New albums remove what the account's default says (17 Dec 2026), unless told otherwise.
	let metadataRemove = extra.metadataRemove && ordered(extra.metadataRemove);
	if (!metadataRemove) {
		const [me] = await exec
			.select({ metadataRemove: photographer.metadataRemove })
			.from(photographer)
			.where(eq(photographer.id, photographerId));
		metadataRemove = accountRemoves(me ?? { metadataRemove: null });
	}

	// The URL key is unique across everyone; retry on the rare collision.
	for (let attempt = 0; attempt < 5; attempt++) {
		const id = newId();
		try {
			await exec.insert(album).values({
				id,
				photographerId,
				title: values.title,
				slug: albumSlug(values.title),
				urlKey: newUrlKey(),
				shootDate: values.shootDate ?? null,
				design,
				metadataRemove,
				keepLocation: !metadataRemove.includes('location'),
				importKey: extra.importKey ?? null
			});
			return requireAlbum(exec, photographerId, id);
		} catch (error) {
			if (dbErrno(error) !== ER_DUP_ENTRY) throw error;
		}
	}
	throw new Error('Could not allocate a gallery address');
}

export function albumFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;

	/**
	 * The prices an update leaves the album with (step 27). Becoming paid without prices takes
	 * the photographer's default prices. A paid album needs a price per photo, and the whole
	 * album must cost more than one photo.
	 */
	async function pricesFor(
		current: typeof album.$inferSelect,
		values: {
			downloadMode?: 'free' | 'paid' | 'off';
			photoPricePence?: number | null;
			albumPricePence?: number | null;
		}
	) {
		let photoPricePence =
			values.photoPricePence === undefined ? current.photoPricePence : values.photoPricePence;
		let albumPricePence =
			values.albumPricePence === undefined ? current.albumPricePence : values.albumPricePence;
		const mode = values.downloadMode ?? current.downloadMode;
		const filled: { photoPricePence?: number | null; albumPricePence?: number | null } = {};
		// Becoming paid: each price not set (and not cleared in this change) takes the default.
		const wantsPhoto = photoPricePence === null;
		const wantsAlbum = albumPricePence === null && values.albumPricePence === undefined;
		if (mode === 'paid' && current.downloadMode !== 'paid' && (wantsPhoto || wantsAlbum)) {
			const [me] = await db
				.select({
					photo: photographer.defaultPhotoPricePence,
					album: photographer.defaultAlbumPricePence
				})
				.from(photographer)
				.where(eq(photographer.id, photographerId));
			if (wantsPhoto) photoPricePence = filled.photoPricePence = me?.photo ?? null;
			if (wantsAlbum) albumPricePence = filled.albumPricePence = me?.album ?? null;
		}
		if (mode === 'paid' && photoPricePence === null)
			throw new InvalidInputError('Set a price per photo', [
				{ path: ['photoPricePence'], message: 'Set a price per photo' }
			]);
		const problem = pricesProblem({ photoPricePence, albumPricePence });
		if (problem)
			throw new InvalidInputError(problem.message, [
				{ path: [problem.field], message: problem.message }
			]);
		return filled;
	}

	return {
		/** Live albums, newest first, with photo count and total original size. */
		async list() {
			const rows = await db
				.select()
				.from(album)
				.where(and(owned(album, photographerId), isNull(album.deletedAt)))
				.orderBy(desc(album.createdAt));
			const totals = await db
				.select({
					albumId: photo.albumId,
					photoCount: sql<number>`count(*)`.mapWith(Number),
					totalBytes: storedBytesSum()
				})
				.from(photo)
				.where(and(owned(photo, photographerId), eq(photo.uploadStatus, 'ready')))
				.groupBy(photo.albumId);
			const byAlbum = new Map(totals.map((t) => [t.albumId, t]));
			return rows.map((a) => ({
				...a,
				photoCount: byAlbum.get(a.id)?.photoCount ?? 0,
				totalBytes: byAlbum.get(a.id)?.totalBytes ?? 0
			}));
		},

		get: (albumId: string) => requireAlbum(db, photographerId, albumId),

		/**
		 * Bytes of original files stored, including albums in Recently deleted: their files are
		 * kept (and billed) until the 30-day purge removes them.
		 */
		async storedBytes() {
			const [row] = await db
				.select({ total: storedBytesSum() })
				.from(photo)
				.where(and(owned(photo, photographerId), eq(photo.uploadStatus, 'ready')));
			return row.total;
		},

		create: (input: z.input<typeof createInput>) => createAlbum(db, photographerId, input),

		/** Changing the title changes the slug. Old links still work: lookups use the key. */
		async update(albumId: string, input: z.input<typeof updateInput>) {
			const { expiresOn, keepLocation, metadataRemove, ...values } = parseInput(updateInput, input);
			const current = await requireAlbum(db, photographerId, albumId);
			// The metadata choice, and keepLocation to match for older releases. keepLocation
			// alone adds or takes location out of the current choice.
			let metadata = {};
			if (metadataRemove !== undefined || keepLocation !== undefined) {
				let kinds = metadataRemove ?? albumRemoves(current);
				if (metadataRemove === undefined)
					kinds = keepLocation
						? kinds.filter((k) => k !== 'location')
						: ordered([...kinds, 'location']);
				kinds = ordered(kinds);
				metadata = { metadataRemove: kinds, keepLocation: !kinds.includes('location') };
			}
			if (values.watermarkId) await requireWatermark(db, photographerId, values.watermarkId);
			let expiry = {};
			if (expiresOn !== undefined) {
				if (expiresOn !== null && expiresOn < ukToday(ctx.now()))
					throw new InvalidInputError('Choose a date from today on', [
						{ path: ['expiresOn'], message: 'Choose a date from today on' }
					]);
				const expiresAt = expiresOn === null ? null : expiresAtFor(expiresOn);
				// A new date gets its own warning.
				if (expiresAt?.getTime() !== current.expiresAt?.getTime())
					expiry = { expiresAt, expiryWarnedAt: null };
			}
			const prices = await pricesFor(current, values);
			const changes = {
				...values,
				...metadata,
				...prices,
				...expiry,
				...(values.title ? { slug: albumSlug(values.title) } : {})
			};
			// Nothing to change (e.g. the same expiry date again).
			if (Object.keys(changes).length === 0) return current;
			await db
				.update(album)
				.set(changes)
				.where(and(eq(album.id, albumId), owned(album, photographerId)));
			return requireAlbum(db, photographerId, albumId);
		},

		async setDesign(albumId: string, design: unknown) {
			const parsed = parseInput(galleryDesignSchema, design);
			await requireAlbum(db, photographerId, albumId);
			await db
				.update(album)
				.set({ design: parsed })
				.where(and(eq(album.id, albumId), owned(album, photographerId)));
		},

		/**
		 * The cover must be a photo in this album with a preview (the database cannot check this).
		 */
		async setCover(albumId: string, input: z.input<typeof coverInput>) {
			const values = parseInput(coverInput, input);
			await requireAlbum(db, photographerId, albumId);
			if (values.photoId) {
				const [p] = await db
					.select({ id: photo.id })
					.from(photo)
					.where(
						and(
							eq(photo.id, values.photoId),
							eq(photo.albumId, albumId),
							owned(photo, photographerId),
							eq(photo.uploadStatus, 'ready'),
							eq(photo.hasPreview, true)
						)
					);
				if (!p) throw new NotFoundError('Photo');
			}
			await db
				.update(album)
				.set({
					...(values.photoId !== undefined ? { coverPhotoId: values.photoId } : {}),
					...(values.focalX !== undefined ? { coverFocalX: values.focalX } : {}),
					...(values.focalY !== undefined ? { coverFocalY: values.focalY } : {})
				})
				.where(and(eq(album.id, albumId), owned(album, photographerId)));
		},

		/**
		 * Publishing makes the gallery reachable by its address; access rules still apply. An album
		 * needs at least one finished photo to be published.
		 */
		async setStatus(albumId: string, status: 'draft' | 'published') {
			const value = parseInput(z.enum(['draft', 'published']), status);
			const current = await requireAlbum(db, photographerId, albumId);
			if (value === 'published' && current.takenDownAt)
				throw new ConflictError(
					'taken_down',
					'This album was removed by Delightbox, so it cannot be published.'
				);
			if (value === 'published') {
				const [ready] = await db
					.select({ id: photo.id })
					.from(photo)
					.where(
						and(
							eq(photo.albumId, albumId),
							owned(photo, photographerId),
							eq(photo.uploadStatus, 'ready')
						)
					)
					.limit(1);
				if (!ready) throw new ConflictError('empty_album', 'Add photos before publishing');
			}
			await db
				.update(album)
				.set({
					status: value,
					publishedAt:
						value === 'published' ? (current.publishedAt ?? ctx.now()) : current.publishedAt
				})
				.where(and(eq(album.id, albumId), owned(album, photographerId)));
		},

		/** Hides the album and starts the 30-day restore window. */
		async delete(albumId: string) {
			await requireAlbum(db, photographerId, albumId);
			await db
				.update(album)
				.set({ deletedAt: ctx.now() })
				.where(and(eq(album.id, albumId), owned(album, photographerId)));
		},

		/** Deleted albums still inside the restore window, most recently deleted first. */
		listDeleted() {
			return db
				.select()
				.from(album)
				.where(
					and(
						owned(album, photographerId),
						isNotNull(album.deletedAt),
						gt(album.deletedAt, restoreCutoff(ctx.now()))
					)
				)
				.orderBy(desc(album.deletedAt));
		},

		/** Only within 30 days of deletion. After that the album counts as gone. */
		async restore(albumId: string) {
			const [result] = await db
				.update(album)
				.set({ deletedAt: null })
				.where(
					and(
						eq(album.id, albumId),
						owned(album, photographerId),
						isNotNull(album.deletedAt),
						gt(album.deletedAt, restoreCutoff(ctx.now()))
					)
				);
			if (result.affectedRows === 0) throw new NotFoundError('Album');
			return requireAlbum(db, photographerId, albumId);
		}
	};
}

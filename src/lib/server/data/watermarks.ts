import { and, asc, count, eq } from 'drizzle-orm';
import { z } from 'zod';
import { fontRefSchema } from '../../design/schema.ts';
import { randomString } from '../ids.ts';
import { owned, type Context, type Executor } from './context.ts';
import { ConflictError, InvalidInputError, NotFoundError, parseInput } from './errors.ts';
import { queueDeletions } from './housekeeping.ts';
import { album, uploadedFont, WATERMARK_POSITIONS, watermark } from './schema.ts';

// Watermarks (step 19). A photographer keeps a list; each album uses one or none. Every edit
// gives the watermark a new random version, and the watermark-copies task remakes copies made
// with an older one (jobs/tasks.ts). Clients never see a clean copy of a watermarked album
// meanwhile (photo-links.ts, CLAUDE.md rule 3).

export const MAX_WATERMARKS = 20;
export const newWatermarkVersion = () => randomString(12);

const hexColour = z.string().regex(/^#[0-9a-f]{6}$/i, 'Use a 6-digit hex colour, e.g. #ffffff');
const common = {
	name: z.string().trim().min(1, 'Give the watermark a name').max(60),
	position: z.enum(WATERMARK_POSITIONS),
	size: z.number().int().min(5).max(50),
	opacity: z.number().int().min(10).max(100)
};
const textFields = {
	text: z.string().trim().min(1, 'Type the watermark text').max(60),
	font: fontRefSchema,
	colour: hexColour
};

const createInput = z.discriminatedUnion('kind', [
	z.strictObject({ kind: z.literal('text'), ...common, ...textFields }),
	// `logoKey`: the watermark's own copy of the logo, made by the caller (watermarks.ts).
	z.strictObject({ kind: z.literal('logo'), ...common, logoKey: z.string().max(255) })
]);

const updateInput = z.strictObject({
	name: common.name.optional(),
	position: common.position.optional(),
	size: common.size.optional(),
	opacity: common.opacity.optional(),
	text: textFields.text.optional(),
	font: textFields.font.optional(),
	colour: textFields.colour.optional(),
	/** A logo watermark's new copy of the logo (the current Branding logo). */
	logoKey: z.string().max(255).optional()
});

export type WatermarkInput = z.input<typeof createInput>;
export type WatermarkChange = z.input<typeof updateInput>;
export type WatermarkRow = typeof watermark.$inferSelect;

/** A watermark of this photographer's, or NotFoundError. */
export async function requireWatermark(exec: Executor, photographerId: string, id: string) {
	const [row] = await exec
		.select()
		.from(watermark)
		.where(and(eq(watermark.id, id), owned(watermark, photographerId)));
	if (!row) throw new NotFoundError('Watermark');
	return row;
}

export function watermarkFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;
	const mine = (id: string) => and(eq(watermark.id, id), owned(watermark, photographerId));

	/** An uploaded font must be one of this photographer's. */
	async function checkFont(exec: Executor, font: string | undefined) {
		if (!font?.startsWith('upload:')) return;
		const [row] = await exec
			.select({ id: uploadedFont.id })
			.from(uploadedFont)
			.where(and(eq(uploadedFont.id, font.slice(7)), owned(uploadedFont, photographerId)));
		if (!row) throw new InvalidInputError('Unknown font');
	}

	function checkLogoKey(key: string | undefined) {
		if (key !== undefined && !key.startsWith(`${photographerId}/brand/`))
			throw new InvalidInputError('The logo must be stored under this photographer');
	}

	return {
		list() {
			return db
				.select()
				.from(watermark)
				.where(owned(watermark, photographerId))
				.orderBy(asc(watermark.createdAt), asc(watermark.id));
		},

		get: (id: string) => requireWatermark(db, photographerId, id),

		async create(input: WatermarkInput) {
			const v = parseInput(createInput, input);
			if (v.kind === 'logo') checkLogoKey(v.logoKey);
			return db.transaction(async (tx) => {
				if (v.kind === 'text') await checkFont(tx, v.font);
				const [{ n }] = await tx
					.select({ n: count() })
					.from(watermark)
					.where(owned(watermark, photographerId))
					.for('update');
				if (n >= MAX_WATERMARKS)
					throw new ConflictError(
						'watermark_limit',
						`You can keep up to ${MAX_WATERMARKS} watermarks.`
					);
				const now = ctx.now();
				const [row] = await tx
					.insert(watermark)
					.values({
						photographerId,
						...v,
						version: newWatermarkVersion(),
						createdAt: now,
						updatedAt: now
					})
					.$returningId();
				return requireWatermark(tx, photographerId, row.id);
			});
		},

		/** Any change gives a new version, so its copies are made again. */
		async update(id: string, input: WatermarkChange) {
			const v = parseInput(updateInput, input);
			checkLogoKey(v.logoKey);
			return db.transaction(async (tx) => {
				const [current] = await tx.select().from(watermark).where(mine(id)).for('update');
				if (!current) throw new NotFoundError('Watermark');
				const textOnly = v.text !== undefined || v.font !== undefined || v.colour !== undefined;
				if (current.kind === 'logo' && textOnly)
					throw new InvalidInputError('A logo watermark has no text, font or colour');
				if (current.kind === 'text' && v.logoKey !== undefined)
					throw new InvalidInputError('A text watermark has no logo');
				await checkFont(tx, v.font);
				await tx
					.update(watermark)
					.set({ ...v, version: newWatermarkVersion(), updatedAt: ctx.now() })
					.where(mine(id));
				if (v.logoKey && current.logoKey && v.logoKey !== current.logoKey)
					await queueDeletions(tx, ctx.now(), [{ key: current.logoKey }]);
				return requireWatermark(tx, photographerId, id);
			});
		},

		/** Albums using the watermark, deleted ones included (they could be restored). */
		async usage(id: string) {
			await requireWatermark(db, photographerId, id);
			return db
				.select({ id: album.id, title: album.title, deletedAt: album.deletedAt })
				.from(album)
				.where(and(owned(album, photographerId), eq(album.watermarkId, id)))
				.orderBy(asc(album.title));
		},

		/** How many of this photographer's albums use each watermark. */
		async albumCounts() {
			const rows = await db
				.select({ id: album.watermarkId, n: count() })
				.from(album)
				.where(owned(album, photographerId))
				.groupBy(album.watermarkId);
			return new Map(rows.filter((r) => r.id).map((r) => [r.id!, r.n]));
		},

		/**
		 * Deletes a watermark no album uses; ConflictError 'in_use' otherwise, so no album
		 * silently goes back to clean photos.
		 */
		async delete(id: string) {
			await db.transaction(async (tx) => {
				const [row] = await tx.select().from(watermark).where(mine(id)).for('update');
				if (!row) throw new NotFoundError('Watermark');
				const [{ n }] = await tx
					.select({ n: count() })
					.from(album)
					.where(and(owned(album, photographerId), eq(album.watermarkId, id)));
				if (n > 0)
					throw new ConflictError(
						'in_use',
						'Albums use this watermark. Choose another for them first.'
					);
				await tx.delete(watermark).where(mine(id));
				if (row.logoKey) await queueDeletions(tx, ctx.now(), [{ key: row.logoKey }]);
			});
		}
	};
}

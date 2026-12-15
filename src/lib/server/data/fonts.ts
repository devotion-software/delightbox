import { and, asc, count, eq, inArray, like } from 'drizzle-orm';
import { z } from 'zod';
import type { GalleryDesign } from '../../design/schema.ts';
import { owned, type Context } from './context.ts';
import { ConflictError, InvalidInputError, NotFoundError, parseInput } from './errors.ts';
import { queueDeletions } from './housekeeping.ts';
import { album, designPreset, uploadedFont } from './schema.ts';

// Uploaded fonts (step 15). A design refers to one as `upload:{id}`. Deleting a font puts the
// designs and presets that use it back on a library font, so nothing points at a missing file.

export const MAX_FONTS = 10;
export const FONT_FORMATS = ['woff2', 'woff', 'ttf', 'otf'] as const;
/** What a design uses in place of a deleted font. */
export const FONT_FALLBACK = { heading: 'Playfair Display', body: 'Inter' } as const;

const fontName = z.string().trim().min(1, 'Give the font a name').max(60);
const fontInput = z.strictObject({
	name: fontName,
	key: z.string().regex(/^[0-9a-z]{25}\/brand\/font-[0-9a-z]{16}\.(woff2|woff|ttf|otf)$/),
	format: z.enum(FONT_FORMATS),
	size: z.number().int().min(1).max(10_000_000)
});

export const fontRef = (fontId: string) => `upload:${fontId}`;
const usesFont = (design: GalleryDesign, ref: string) =>
	design.fonts.heading === ref || design.fonts.body === ref;
const withoutFont = (design: GalleryDesign, ref: string): GalleryDesign => ({
	...design,
	fonts: {
		heading: design.fonts.heading === ref ? FONT_FALLBACK.heading : design.fonts.heading,
		body: design.fonts.body === ref ? FONT_FALLBACK.body : design.fonts.body
	}
});

export function fontFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;
	const mine = (fontId: string) =>
		and(eq(uploadedFont.id, fontId), owned(uploadedFont, photographerId));

	/** Albums (deleted ones included) and presets whose design uses the font. */
	async function users(fontId: string) {
		const ref = fontRef(fontId);
		// The JSON text contains the reference; the parsed design confirms it.
		const pattern = `%${ref}%`;
		const [albums, presets] = await Promise.all([
			db
				.select({ id: album.id, title: album.title, design: album.design })
				.from(album)
				.where(and(owned(album, photographerId), like(album.design, pattern))),
			db
				.select({ id: designPreset.id, name: designPreset.name, design: designPreset.design })
				.from(designPreset)
				.where(and(owned(designPreset, photographerId), like(designPreset.design, pattern)))
		]);
		return {
			albums: albums.filter((a) => usesFont(a.design, ref)),
			presets: presets.filter((p) => usesFont(p.design, ref))
		};
	}

	return {
		list() {
			return db
				.select()
				.from(uploadedFont)
				.where(owned(uploadedFont, photographerId))
				.orderBy(asc(uploadedFont.createdAt));
		},

		/** The fonts among these design references (others, and other photographers', are left out). */
		async forRefs(refs: string[]) {
			const ids = refs.filter((r) => r.startsWith('upload:')).map((r) => r.slice(7));
			if (!ids.length) return [];
			return db
				.select()
				.from(uploadedFont)
				.where(and(owned(uploadedFont, photographerId), inArray(uploadedFont.id, ids)));
		},

		async create(input: z.input<typeof fontInput>) {
			const v = parseInput(fontInput, input);
			if (!v.key.startsWith(`${photographerId}/`))
				throw new InvalidInputError('The font must be stored under this photographer');
			return db.transaction(async (tx) => {
				const [{ n }] = await tx
					.select({ n: count() })
					.from(uploadedFont)
					.where(owned(uploadedFont, photographerId))
					.for('update');
				if (n >= MAX_FONTS)
					throw new ConflictError('font_limit', `You can upload up to ${MAX_FONTS} fonts.`);
				const [row] = await tx
					.insert(uploadedFont)
					.values({
						photographerId,
						name: v.name,
						objectKey: v.key,
						format: v.format,
						size: v.size,
						createdAt: ctx.now()
					})
					.$returningId();
				return row.id;
			});
		},

		async rename(fontId: string, name: string) {
			const value = parseInput(fontName, name);
			const [result] = await db.update(uploadedFont).set({ name: value }).where(mine(fontId));
			if (result.affectedRows === 0) throw new NotFoundError('Font');
		},

		/** Album titles and preset names that use the font, for the delete warning. */
		async usage(fontId: string) {
			const [row] = await db.select({ id: uploadedFont.id }).from(uploadedFont).where(mine(fontId));
			if (!row) throw new NotFoundError('Font');
			const u = await users(fontId);
			return {
				albums: u.albums.map((a) => ({ id: a.id, title: a.title })),
				presets: u.presets.map((p) => ({ id: p.id, name: p.name }))
			};
		},

		/** Deletes the font, moves its designs to library fonts and queues the file for deletion. */
		async delete(fontId: string) {
			const ref = fontRef(fontId);
			await db.transaction(async (tx) => {
				const [row] = await tx
					.select({ objectKey: uploadedFont.objectKey })
					.from(uploadedFont)
					.where(mine(fontId))
					.for('update');
				if (!row) throw new NotFoundError('Font');
				const u = await users(fontId);
				for (const a of u.albums)
					await tx
						.update(album)
						.set({ design: withoutFont(a.design, ref) })
						.where(and(eq(album.id, a.id), owned(album, photographerId)));
				for (const p of u.presets)
					await tx
						.update(designPreset)
						.set({ design: withoutFont(p.design, ref) })
						.where(and(eq(designPreset.id, p.id), owned(designPreset, photographerId)));
				await tx.delete(uploadedFont).where(mine(fontId));
				await queueDeletions(tx, ctx.now(), [{ key: row.objectKey }]);
			});
		}
	};
}

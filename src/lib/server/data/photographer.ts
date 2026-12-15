import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { isReservedSlug, slugify } from '../slugs.ts';
import { ER_DUP_ENTRY, InvalidInputError, NotFoundError, dbErrno, parseInput } from './errors.ts';
import type { Context } from './context.ts';
import { photographer } from './schema.ts';

const businessName = z.string().trim().min(1).max(120);
const hexColour = z.string().regex(/^#[0-9a-f]{6}$/i, 'Use a 6-digit hex colour');

export function photographerFunctions(ctx: Context, photographerId: string) {
	return {
		async get() {
			const [row] = await ctx.db
				.select()
				.from(photographer)
				.where(eq(photographer.id, photographerId));
			if (!row) throw new NotFoundError('Photographer');
			return row;
		},

		async update(input: { businessName?: string; brandColour?: string | null }) {
			const values = parseInput(
				z.strictObject({
					businessName: businessName.optional(),
					brandColour: hexColour.nullable().optional()
				}),
				input
			);
			const [result] = await ctx.db
				.update(photographer)
				.set(values)
				.where(eq(photographer.id, photographerId));
			if (result.affectedRows === 0) throw new NotFoundError('Photographer');
		}
	};
}

/**
 * Creates a tenant. Not scoped, because there is no photographer yet: called once at
 * sign-up (data/signup.ts). Tests call it without a user. The slug comes from the business name, made unique with -2, -3, ...
 */
export async function createPhotographer(
	ctx: Context,
	input: { businessName: string; userId?: string }
) {
	const { businessName: name, userId } = parseInput(
		z.strictObject({ businessName, userId: z.string().length(25).optional() }),
		input
	);
	let base = slugify(name, 50, 'studio');
	if (isReservedSlug(base)) base = `${base}-studio`;

	for (let n = 1; n <= 50; n++) {
		const slug = n === 1 ? base : `${base}-${n}`;
		try {
			const [row] = await ctx.db
				.insert(photographer)
				.values({ slug, businessName: name, userId })
				.$returningId();
			return { id: row.id, slug };
		} catch (error) {
			if (dbErrno(error) !== ER_DUP_ENTRY) throw error;
		}
	}
	throw new InvalidInputError('Could not find a free address for this business name');
}

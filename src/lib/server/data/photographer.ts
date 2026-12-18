import { eq } from 'drizzle-orm';
import { queueDeletions } from './housekeeping.ts';
import { z } from 'zod';
import { isReservedSlug, slugify } from '../slugs.ts';
import {
	ConflictError,
	ER_DUP_ENTRY,
	InvalidInputError,
	NotFoundError,
	dbErrno,
	parseInput
} from './errors.ts';
import type { Context } from './context.ts';
import { accountRemoves } from '../../metadata/kinds.ts';
import { metadataKindsSchema, photographer } from './schema.ts';

const businessName = z.string().trim().min(1).max(120);
const hexColour = z
	.string()
	.regex(/^#[0-9a-f]{6}$/i, 'Use a 6-digit hex colour')
	.transform((c) => c.toLowerCase());
/** The studio part of gallery addresses. Lower-case letters, digits and single dashes. */
const studioSlug = z
	.string()
	.trim()
	.toLowerCase()
	.min(3, 'Use at least 3 characters')
	.max(50, 'Use at most 50 characters')
	.regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use letters, numbers and single dashes')
	.refine((slug) => !isReservedSlug(slug), 'This address is reserved');

/** Gallery email wording: plain text with {album}, {studio} and {date}. */
export const DEFAULT_EMAIL_SUBJECT = 'Your photos from {studio} are ready';
export const DEFAULT_EMAIL_MESSAGE =
	'Hello,\n\nYour gallery "{album}" is ready to view. I hope you enjoy the photos.\n\n{studio}';
const wording = z.strictObject({
	subject: z.string().trim().min(1, 'Write a subject').max(200),
	message: z.string().trim().min(1, 'Write a message').max(5000)
});

/** A logo stored in the photo bucket (see logo.ts for the checks before this). */
const logoInput = z.strictObject({
	key: z.string().regex(/^[0-9a-z]{25}\/brand\/logo-[0-9a-z]{16}\.(webp|png|jpg)$/),
	width: z.number().int().min(16).max(4000),
	height: z.number().int().min(16).max(4000)
});

/** A gallery icon stored in the photo bucket (icon.ts makes it). */
const iconKey = z.string().regex(/^[0-9a-z]{25}\/brand\/icon-[0-9a-z]{16}\.png$/);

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

		/**
		 * Business name, brand colour and studio address. Changing the address keeps old links
		 * working: galleries are found by their key and redirected to the current address.
		 */
		async update(input: { businessName?: string; brandColour?: string | null; slug?: string }) {
			const values = parseInput(
				z.strictObject({
					businessName: businessName.optional(),
					brandColour: hexColour.nullable().optional(),
					slug: studioSlug.optional()
				}),
				input
			);
			try {
				const [result] = await ctx.db
					.update(photographer)
					.set(values)
					.where(eq(photographer.id, photographerId));
				if (result.affectedRows === 0) throw new NotFoundError('Photographer');
			} catch (error) {
				if (dbErrno(error) === ER_DUP_ENTRY)
					throw new ConflictError('slug_taken', 'Another studio uses this address');
				throw error;
			}
		},

		/** Sets a new logo; the old file is queued for deletion in the same transaction. */
		async setLogo(input: z.input<typeof logoInput>) {
			const v = parseInput(logoInput, input);
			if (!v.key.startsWith(`${photographerId}/`))
				throw new InvalidInputError('The logo must be stored under this photographer');
			return ctx.db.transaction(async (tx) => {
				const [row] = await tx
					.select({ logoKey: photographer.logoKey })
					.from(photographer)
					.where(eq(photographer.id, photographerId));
				if (!row) throw new NotFoundError('Photographer');
				await tx
					.update(photographer)
					.set({ logoKey: v.key, logoWidth: v.width, logoHeight: v.height })
					.where(eq(photographer.id, photographerId));
				if (row.logoKey) await queueDeletions(tx, ctx.now(), [{ key: row.logoKey }]);
			});
		},

		/** Sets a new gallery icon; the old file is queued for deletion in the same transaction. */
		async setIcon(key: string) {
			const v = parseInput(iconKey, key);
			if (!v.startsWith(`${photographerId}/`))
				throw new InvalidInputError('The icon must be stored under this photographer');
			await ctx.db.transaction(async (tx) => {
				const [row] = await tx
					.select({ iconKey: photographer.iconKey })
					.from(photographer)
					.where(eq(photographer.id, photographerId))
					.for('update');
				if (!row) throw new NotFoundError('Photographer');
				await tx
					.update(photographer)
					.set({ iconKey: v })
					.where(eq(photographer.id, photographerId));
				if (row.iconKey) await queueDeletions(tx, ctx.now(), [{ key: row.iconKey }]);
			});
		},

		/** Back to the Delightbox icon. */
		async removeIcon() {
			await ctx.db.transaction(async (tx) => {
				const [row] = await tx
					.select({ iconKey: photographer.iconKey })
					.from(photographer)
					.where(eq(photographer.id, photographerId))
					.for('update');
				if (!row?.iconKey) return;
				await tx
					.update(photographer)
					.set({ iconKey: null })
					.where(eq(photographer.id, photographerId));
				await queueDeletions(tx, ctx.now(), [{ key: row.iconKey }]);
			});
		},

		async removeLogo() {
			return ctx.db.transaction(async (tx) => {
				const [row] = await tx
					.select({ logoKey: photographer.logoKey })
					.from(photographer)
					.where(eq(photographer.id, photographerId));
				if (!row) throw new NotFoundError('Photographer');
				if (!row.logoKey) return;
				await tx
					.update(photographer)
					.set({ logoKey: null, logoWidth: null, logoHeight: null })
					.where(eq(photographer.id, photographerId));
				await queueDeletions(tx, ctx.now(), [{ key: row.logoKey }]);
			});
		},

		/** The wording for gallery emails, with the defaults filled in. */
		async emailWording() {
			const [row] = await ctx.db
				.select({ subject: photographer.emailSubject, message: photographer.emailMessage })
				.from(photographer)
				.where(eq(photographer.id, photographerId));
			if (!row) throw new NotFoundError('Photographer');
			return {
				subject: row.subject ?? DEFAULT_EMAIL_SUBJECT,
				message: row.message ?? DEFAULT_EMAIL_MESSAGE,
				custom: row.subject !== null || row.message !== null
			};
		},

		/** The metadata new albums remove at upload (17 Dec 2026). */
		async metadataDefault() {
			const [row] = await ctx.db
				.select({ metadataRemove: photographer.metadataRemove })
				.from(photographer)
				.where(eq(photographer.id, photographerId));
			if (!row) throw new NotFoundError('Photographer');
			return accountRemoves(row);
		},

		/** Sets it. Existing albums keep their own choice. */
		async setMetadataDefault(kinds: z.input<typeof metadataKindsSchema>) {
			const value = accountRemoves({ metadataRemove: parseInput(metadataKindsSchema, kinds) });
			const [result] = await ctx.db
				.update(photographer)
				.set({ metadataRemove: value })
				.where(eq(photographer.id, photographerId));
			if (result.affectedRows === 0) throw new NotFoundError('Photographer');
			return value;
		},

		/** Saves the wording; null goes back to the default. */
		async setEmailWording(input: z.input<typeof wording> | null) {
			const v = input === null ? null : parseInput(wording, input);
			const [result] = await ctx.db
				.update(photographer)
				.set({ emailSubject: v?.subject ?? null, emailMessage: v?.message ?? null })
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

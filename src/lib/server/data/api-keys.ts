import { and, desc, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { lockPhotographer } from './billing.ts';
import { owned, type Context } from './context.ts';
import { ConflictError, NotFoundError, parseInput } from './errors.ts';
import { apiKey, photographer } from './schema.ts';

// Photographers' API keys (owner, 22 Dec 2026). What a key may reach is decided in
// src/lib/server/api-keys.ts; here are only the records.

export const MAX_API_KEYS = 10;
/** How stale `last_used_at` may get before a request writes it again. */
const LAST_USED_EVERY_MS = 5 * 60_000;

const newKey = z.strictObject({
	name: z.string().trim().min(1, 'Name the key').max(60, 'Keep it under 60 characters'),
	tokenHash: z.string().regex(/^[0-9a-f]{64}$/),
	lastFour: z.string().length(4)
});

export function apiKeyFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;

	return {
		/** Newest first, without the hash. */
		list() {
			return db
				.select({
					id: apiKey.id,
					name: apiKey.name,
					lastFour: apiKey.lastFour,
					lastUsedAt: apiKey.lastUsedAt,
					createdAt: apiKey.createdAt
				})
				.from(apiKey)
				.where(owned(apiKey, photographerId))
				.orderBy(desc(apiKey.createdAt), desc(apiKey.id));
		},

		async create(input: z.input<typeof newKey>) {
			const values = parseInput(newKey, input);
			return db.transaction(async (tx) => {
				// Two at once cannot both slip under the limit.
				await lockPhotographer(tx, photographerId);
				const [count] = await tx
					.select({ n: sql<number>`count(*)`.mapWith(Number) })
					.from(apiKey)
					.where(owned(apiKey, photographerId));
				if (count.n >= MAX_API_KEYS)
					throw new ConflictError(
						'too_many_api_keys',
						`You can have up to ${MAX_API_KEYS} keys. Delete one you no longer use.`
					);
				const createdAt = ctx.now();
				const [created] = await tx
					.insert(apiKey)
					.values({ ...values, photographerId, createdAt })
					.$returningId();
				return {
					id: created.id,
					name: values.name,
					lastFour: values.lastFour,
					lastUsedAt: null,
					createdAt
				};
			});
		},

		/** The key stops working at once. */
		async delete(keyId: string) {
			const [result] = await db
				.delete(apiKey)
				.where(and(eq(apiKey.id, keyId), owned(apiKey, photographerId)));
			if (result.affectedRows === 0) throw new NotFoundError('API key');
		}
	};
}

/**
 * Whose key this is, by its hash. Unscoped: it is how the photographer is found. Null when there
 * is no such key, or its account is suspended (a suspended studio's photos are not shown).
 */
export async function findApiKey(ctx: Context, tokenHash: string) {
	const [found] = await ctx.db
		.select({ id: apiKey.id, photographerId: apiKey.photographerId })
		.from(apiKey)
		.innerJoin(photographer, eq(photographer.id, apiKey.photographerId))
		.where(and(eq(apiKey.tokenHash, tokenHash), isNull(photographer.suspendedAt)));
	if (!found) return null;
	const now = ctx.now();
	await ctx.db
		.update(apiKey)
		.set({ lastUsedAt: now })
		.where(
			and(
				eq(apiKey.id, found.id),
				or(
					isNull(apiKey.lastUsedAt),
					lt(apiKey.lastUsedAt, new Date(now.getTime() - LAST_USED_EVERY_MS))
				)
			)
		);
	return found;
}

import { and, asc, desc, eq, gte, lt, lte } from 'drizzle-orm';
import type { Context } from './context.ts';
import { photographer, usageSnapshot } from './schema.ts';

// Stored-bytes samples for billing (step 21), read for one photographer.

export function usageFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;
	const mine = eq(usageSnapshot.photographerId, photographerId);

	return {
		/**
		 * Samples from `from` to `to` (UK dates, inclusive), and the last one before `from`
		 * (to fill a missed day at the start of a month), oldest first.
		 */
		async between(from: string, to: string) {
			const [before] = await db
				.select({ day: usageSnapshot.day, bytes: usageSnapshot.bytes })
				.from(usageSnapshot)
				.where(and(mine, lt(usageSnapshot.day, from)))
				.orderBy(desc(usageSnapshot.day))
				.limit(1);
			const rows = await db
				.select({ day: usageSnapshot.day, bytes: usageSnapshot.bytes })
				.from(usageSnapshot)
				.where(and(mine, gte(usageSnapshot.day, from), lte(usageSnapshot.day, to)))
				.orderBy(asc(usageSnapshot.day));
			return { before: before ?? null, rows };
		},

		/** When the account was made: months before it have no bill. */
		async since() {
			const [row] = await db
				.select({ createdAt: photographer.createdAt })
				.from(photographer)
				.where(eq(photographer.id, photographerId));
			return row.createdAt;
		}
	};
}

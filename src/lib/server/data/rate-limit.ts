import { createHash } from 'node:crypto';
import { and, eq, lt, sql } from 'drizzle-orm';
import type { Context } from './context.ts';
import { rateLimit } from './schema.ts';

export type Rule = {
	dimension: string;
	limit: number;
	windowMs: number;
	/**
	 * An earlier rule's dimension. While this (wider) rule is over its limit, a call that is
	 * the first for that dimension in the last two windows still gets through. Used so a flood
	 * of wrong guesses on one album cannot lock out clients trying for the first time.
	 */
	newcomersExempt?: string;
};
export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

const hashKey = (policy: string, dimension: string, value: string) =>
	createHash('sha256').update(`${policy}\u0000${dimension}\u0000${value}`).digest('hex');

/**
 * Sliding-window rate limiting with two fixed windows: the estimate is this window's count
 * plus the previous window's, weighted by how much of it still overlaps. A refused call still
 * counts against the rule that refused it, so hammering a limit keeps it closed for that caller,
 * but not against the wider rules after it: otherwise one caller's refused flood would close a
 * shared limit (an album's, say) for everyone.
 */
export function rateLimitFunctions(ctx: Context) {
	const { db } = ctx;

	async function hitRule(
		policy: string,
		rule: Rule,
		value: string
	): Promise<RateLimitResult & { first: boolean }> {
		const now = ctx.now().getTime();
		const w = rule.windowMs;
		const current = Math.floor(now / w) * w;
		const key = hashKey(policy, rule.dimension, value);
		const expiresAt = new Date(current + 2 * w);

		// LAST_INSERT_ID(expr) hands back this call's own new count, atomically, so parallel
		// requests each see a distinct number and no more than `limit` get through.
		const [header] = await db.execute(sql`
			insert into ${rateLimit} (key_hash, window_start, count, expires_at)
			values (${key}, ${current}, 1, ${expiresAt})
			on duplicate key update count = last_insert_id(count + 1)`);
		const insertId = Number((header as unknown as { insertId: number }).insertId);
		const count = insertId > 0 ? insertId : 1;

		const [prev] = await db
			.select({ count: rateLimit.count })
			.from(rateLimit)
			.where(and(eq(rateLimit.keyHash, key), eq(rateLimit.windowStart, current - w)));
		const previous = prev?.count ?? 0;
		const overlap = 1 - (now - current) / w;
		const estimate = count + previous * overlap;
		const first = count === 1 && previous === 0;
		if (estimate <= rule.limit) return { allowed: true, first };

		// When will the estimate fall back to the limit?
		let waitMs: number;
		if (count > rule.limit || previous === 0) {
			waitMs = current + w - now; // this window alone is over: wait for the next one
		} else {
			waitMs = current + w * (1 - (rule.limit - count) / previous) - now;
		}
		return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)), first };
	}

	return {
		/**
		 * Counts one attempt against the rules in order (narrowest first). The first rule that
		 * refuses decides; later rules are not counted.
		 */
		async hit(
			policy: string,
			rules: readonly Rule[],
			values: Record<string, string>
		): Promise<RateLimitResult> {
			for (const rule of rules)
				if (values[rule.dimension] === undefined)
					throw new Error(`Rate limit ${policy}: missing ${rule.dimension}`);
			const firstFor = new Map<string, boolean>();
			for (const rule of rules) {
				const result = await hitRule(policy, rule, values[rule.dimension]);
				firstFor.set(rule.dimension, result.first);
				if (result.allowed) continue;
				if (rule.newcomersExempt && firstFor.get(rule.newcomersExempt)) continue;
				return { allowed: false, retryAfterSeconds: result.retryAfterSeconds };
			}
			return { allowed: true };
		},

		/** Deletes windows that can no longer affect any decision. */
		async purgeExpired() {
			const [result] = await db.delete(rateLimit).where(lt(rateLimit.expiresAt, ctx.now()));
			return result.affectedRows;
		}
	};
}

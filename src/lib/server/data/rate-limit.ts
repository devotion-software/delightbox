import { createHash } from 'node:crypto';
import { and, eq, lt, sql } from 'drizzle-orm';
import type { Context } from './context.ts';
import { rateLimit } from './schema.ts';

export type Rule = { dimension: string; limit: number; windowMs: number };
export type RateLimitResult = { allowed: true } | { allowed: false; retryAfterSeconds: number };

const hashKey = (policy: string, dimension: string, value: string) =>
	createHash('sha256').update(`${policy}\u0000${dimension}\u0000${value}`).digest('hex');

/**
 * Sliding-window rate limiting with two fixed windows: the estimate is this window's count
 * plus the previous window's, weighted by how much of it still overlaps. Every call counts,
 * including refused ones, so hammering a limit keeps it closed.
 */
export function rateLimitFunctions(ctx: Context) {
	const { db } = ctx;

	async function hitRule(policy: string, rule: Rule, value: string): Promise<RateLimitResult> {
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
		if (estimate <= rule.limit) return { allowed: true };

		// When will the estimate fall back to the limit?
		let waitMs: number;
		if (count > rule.limit || previous === 0) {
			waitMs = current + w - now; // this window alone is over: wait for the next one
		} else {
			waitMs = current + w * (1 - (rule.limit - count) / previous) - now;
		}
		return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(waitMs / 1000)) };
	}

	return {
		/** Counts one attempt against every rule; refused if any rule is over its limit. */
		async hit(policy: string, rules: readonly Rule[], values: Record<string, string>) {
			let worst: RateLimitResult = { allowed: true };
			for (const rule of rules) {
				const value = values[rule.dimension];
				if (value === undefined) throw new Error(`Rate limit ${policy}: missing ${rule.dimension}`);
				const result = await hitRule(policy, rule, value);
				if (
					!result.allowed &&
					(worst.allowed || result.retryAfterSeconds > worst.retryAfterSeconds)
				) {
					worst = result;
				}
			}
			return worst;
		},

		/** Deletes windows that can no longer affect any decision. */
		async purgeExpired() {
			const [result] = await db.delete(rateLimit).where(lt(rateLimit.expiresAt, ctx.now()));
			return result.affectedRows;
		}
	};
}

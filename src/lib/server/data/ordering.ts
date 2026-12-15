import { and, inArray, sql, type Column, type SQL } from 'drizzle-orm';
import type { MySqlTable } from 'drizzle-orm/mysql-core';
import type { Executor } from './context.ts';
import { ConflictError, InvalidInputError } from './errors.ts';

/**
 * Checks that `ids` is exactly the current set (same members, no repeats, none missing or
 * extra), so a reorder can never pull in another album's or photographer's rows. A repeat is
 * invalid input; a different set is a conflict (409 stale_order).
 */
export function assertSameSet(current: string[], ids: string[], what: string) {
	const wanted = new Set(ids);
	const have = new Set(current);
	if (wanted.size !== ids.length) throw new InvalidInputError(`Duplicate ${what} in new order`);
	if (wanted.size !== have.size || ids.some((id) => !have.has(id))) {
		// Usually another tab added or removed one meanwhile: the caller should reload.
		throw new ConflictError('stale_order', `New order must list exactly the current ${what}`);
	}
}

/** Sets position = index for each ID, in one UPDATE per 500 rows. `scope` must include tenancy. */
export async function writePositions(
	exec: Executor,
	table: MySqlTable & { id: Column; position: Column },
	ids: string[],
	scope: SQL | undefined,
	start = 0
) {
	for (let i = 0; i < ids.length; i += 500) {
		const chunk = ids.slice(i, i + 500);
		const cases = sql.join(
			chunk.map((id, j) => sql`when ${id} then ${start + i + j}`),
			sql` `
		);
		await exec
			.update(table)
			.set({ position: sql`case ${table.id} ${cases} end` })
			.where(and(inArray(table.id, chunk), scope));
	}
}

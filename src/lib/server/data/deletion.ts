import { and, count, eq, gt, inArray, lt, lte, or, sql } from 'drizzle-orm';
import { sameHash } from '../secrets.ts';
import { owned, type Context } from './context.ts';
import { UNPAID_STATUSES } from './billing.ts';
import { NotFoundError } from './errors.ts';
import { album, contentReport, deletionCode, invoice, photo, photographer } from './schema.ts';

// Account deletion (step 25): what would go, and the emailed code that confirms it. The purge
// itself is purge.account(); src/lib/server/account-deletion.ts runs the whole thing.

/** A wrong code this many times and it stops working; they ask for a new one. */
export const DELETION_CODE_ATTEMPTS = 3;

export function deletionFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;

	return {
		/** What deleting would remove, and what stands in the way of the photographer doing it. */
		async summary() {
			const [[me], [albums], [photos], [reports], [unpaid]] = await Promise.all([
				db
					.select({
						createdAt: photographer.createdAt,
						suspendedAt: photographer.suspendedAt
					})
					.from(photographer)
					.where(eq(photographer.id, photographerId)),
				db.select({ n: count() }).from(album).where(owned(album, photographerId)),
				db
					.select({
						n: count(),
						bytes: sql<number>`coalesce(sum(${photo.originalBytes}), 0)`.mapWith(Number)
					})
					.from(photo)
					.where(and(owned(photo, photographerId), eq(photo.uploadStatus, 'ready'))),
				db
					.select({ n: count() })
					.from(contentReport)
					.where(
						and(eq(contentReport.photographerId, photographerId), eq(contentReport.status, 'open'))
					),
				db
					.select({ n: count() })
					.from(invoice)
					.where(
						and(
							eq(invoice.photographerId, photographerId),
							inArray(invoice.status, UNPAID_STATUSES)
						)
					)
			]);
			if (!me) throw new NotFoundError('Photographer');
			return {
				createdAt: me.createdAt,
				suspended: me.suspendedAt !== null,
				albums: albums.n,
				photos: photos.n,
				storedBytes: photos.bytes,
				openReports: reports.n,
				unpaidBills: unpaid.n
			};
		},

		/** Replaces any earlier code: only the newest works. */
		async saveCode(codeHash: string, expiresAt: Date) {
			const now = ctx.now();
			await db
				.insert(deletionCode)
				.values({ photographerId, codeHash, expiresAt, attempts: 0, createdAt: now })
				.onDuplicateKeyUpdate({ set: { codeHash, expiresAt, attempts: 0, createdAt: now } });
		},

		/**
		 * Checks a typed code. Every check uses up a try, right or wrong; a right code is used up.
		 */
		async useCode(codeHash: string) {
			const mine = eq(deletionCode.photographerId, photographerId);
			const [result] = await db
				.update(deletionCode)
				.set({ attempts: sql`${deletionCode.attempts} + 1` })
				.where(
					and(
						mine,
						gt(deletionCode.expiresAt, ctx.now()),
						lt(deletionCode.attempts, DELETION_CODE_ATTEMPTS)
					)
				);
			if (result.affectedRows === 0) return false;
			const [code] = await db
				.select({ codeHash: deletionCode.codeHash })
				.from(deletionCode)
				.where(mine);
			if (!code || !sameHash(code.codeHash, codeHash)) return false;
			await db.delete(deletionCode).where(mine);
			return true;
		}
	};
}

/** Housekeeping: deletion codes that expired or ran out of tries. */
export async function removeSpentDeletionCodes(ctx: Context) {
	const [result] = await ctx.db
		.delete(deletionCode)
		.where(
			or(
				lte(deletionCode.expiresAt, ctx.now()),
				sql`${deletionCode.attempts} >= ${DELETION_CODE_ATTEMPTS}`
			)
		);
	return result.affectedRows;
}

import { and, desc, eq, gte, sql } from 'drizzle-orm';
import { requireAlbum } from './albums.ts';
import { owned, type Context } from './context.ts';
import { emailOutbox, galleryEmail } from './schema.ts';

// Gallery links emailed to clients (step 14), for the album's "sent to" list and the daily cap.

export function galleryEmailFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;

	return {
		/** Records sends, each with its queued email. */
		async record(albumId: string, sends: { email: string; outboxId: string }[]) {
			await requireAlbum(db, photographerId, albumId);
			if (!sends.length) return;
			await db.insert(galleryEmail).values(
				sends.map((s) => ({
					photographerId,
					albumId,
					email: s.email,
					outboxId: s.outboxId,
					createdAt: ctx.now()
				}))
			);
		},

		/** Newest first, with delivery status while the queued email is kept (90 days). */
		async list(albumId: string) {
			await requireAlbum(db, photographerId, albumId);
			const rows = await db
				.select({
					id: galleryEmail.id,
					email: galleryEmail.email,
					createdAt: galleryEmail.createdAt,
					status: emailOutbox.status
				})
				.from(galleryEmail)
				.leftJoin(emailOutbox, eq(emailOutbox.id, galleryEmail.outboxId))
				.where(and(eq(galleryEmail.albumId, albumId), owned(galleryEmail, photographerId)))
				.orderBy(desc(galleryEmail.createdAt))
				.limit(500);
			return rows.map((r) => ({
				...r,
				// Sent emails' records are removed after 90 days: by then it was sent or failed long ago.
				status: r.status === 'sending' ? ('queued' as const) : (r.status ?? ('sent' as const))
			}));
		},

		/** How many gallery emails this photographer has sent since `since` (the daily cap). */
		async countSince(since: Date) {
			const [row] = await db
				.select({ n: sql<number>`count(*)`.mapWith(Number) })
				.from(galleryEmail)
				.where(and(owned(galleryEmail, photographerId), gte(galleryEmail.createdAt, since)));
			return row.n;
		}
	};
}

import { and, asc, eq, gte, inArray, isNotNull, lt, lte, or, sql } from 'drizzle-orm';
import { newId } from '../ids.ts';
import type { Context } from './context.ts';
import { emailOutbox } from './schema.ts';

export type OutboxMessage = {
	kind: string;
	priority: 0 | 1;
	to: string;
	subject: string;
	html: string;
	text: string;
	/** For emails carrying a secret: wipe the body after sending, or at this time if unsent. */
	wipeAt?: Date;
	photographerId?: string;
	/** Sent as "{fromName} via {app}" (gallery emails). */
	fromName?: string;
	/** Replies go here (the photographer), not to the app's address. */
	replyTo?: string;
};

export type ClaimedEmail = typeof emailOutbox.$inferSelect;

const DAY = 24 * 60 * 60 * 1000;
const RETENTION_DAYS = 90;

export function emailOutboxFunctions(ctx: Context) {
	const { db } = ctx;
	const mine = (id: string, token: string) =>
		and(
			eq(emailOutbox.id, id),
			eq(emailOutbox.claimToken, token),
			eq(emailOutbox.status, 'sending')
		);
	/** Codes are in the subject line too (sign-in and gallery codes), so it goes with the body. */
	const REMOVED_SUBJECT = '(removed: it contained a code)';
	const subjectUnlessSecret = sql<string>`case when ${emailOutbox.wipeAt} is null then ${emailOutbox.subject} else ${REMOVED_SUBJECT} end`;
	const wiped = { html: null, text: null, subject: subjectUnlessSecret } as const;

	return {
		async enqueue(m: OutboxMessage): Promise<string> {
			const id = newId();
			await db.insert(emailOutbox).values({
				id,
				kind: m.kind,
				priority: m.priority,
				toAddress: m.to,
				subject: m.subject,
				html: m.html,
				text: m.text,
				wipeAt: m.wipeAt ?? null,
				photographerId: m.photographerId ?? null,
				fromName: m.fromName ?? null,
				replyTo: m.replyTo ?? null,
				nextAttemptAt: ctx.now()
			});
			return id;
		},

		get: async (id: string) =>
			(await db.select().from(emailOutbox).where(eq(emailOutbox.id, id)))[0] ?? null,

		/**
		 * Atomically claims due emails for one worker: queued and due, or stuck in "sending"
		 * past their lock (a crashed worker). Two workers can never claim the same row.
		 */
		async claim(opts: { priority: 0 | 1; limit: number; lockMs: number; id?: string }) {
			if (opts.limit <= 0) return [];
			const token = newId();
			const now = ctx.now();
			const due = or(
				and(eq(emailOutbox.status, 'queued'), lte(emailOutbox.nextAttemptAt, now)),
				and(eq(emailOutbox.status, 'sending'), lt(emailOutbox.lockedUntil, now))
			);
			await db
				.update(emailOutbox)
				.set({
					status: 'sending',
					claimToken: token,
					lockedUntil: new Date(now.getTime() + opts.lockMs),
					attempts: sql`${emailOutbox.attempts} + 1`
				})
				.where(
					and(
						due,
						eq(emailOutbox.priority, opts.priority),
						opts.id ? eq(emailOutbox.id, opts.id) : undefined
					)
				)
				.orderBy(asc(emailOutbox.nextAttemptAt), asc(emailOutbox.id))
				.limit(opts.limit);
			const rows = await db.select().from(emailOutbox).where(eq(emailOutbox.claimToken, token));
			return rows.map((r) => ({ ...r, claimToken: token }));
		},

		/** Sent since the start of the UTC day and the UTC month (Resend's quota periods). */
		async sentCounts() {
			const now = ctx.now();
			const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
			const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
			const count = async (since: Date) => {
				const [row] = await db
					.select({ n: sql<number>`count(*)`.mapWith(Number) })
					.from(emailOutbox)
					.where(and(eq(emailOutbox.status, 'sent'), gte(emailOutbox.sentAt, since)));
				return row.n;
			};
			return { today: await count(day), month: await count(month) };
		},

		async markSent(id: string, token: string, providerId: string) {
			const keepUnlessSecret = (col: typeof emailOutbox.html | typeof emailOutbox.text) =>
				sql`case when ${emailOutbox.wipeAt} is null then ${col} else null end`;
			await db
				.update(emailOutbox)
				.set({
					status: 'sent',
					sentAt: ctx.now(),
					providerId,
					lastError: null,
					claimToken: null,
					lockedUntil: null,
					html: keepUnlessSecret(emailOutbox.html),
					text: keepUnlessSecret(emailOutbox.text),
					subject: subjectUnlessSecret
				})
				.where(mine(id, token));
		},

		/** Try again later; this attempt counts towards the limit. */
		async markRetry(id: string, token: string, at: Date, error: string) {
			await db
				.update(emailOutbox)
				.set({
					status: 'queued',
					nextAttemptAt: at,
					lastError: error.slice(0, 500),
					claimToken: null,
					lockedUntil: null
				})
				.where(mine(id, token));
		},

		/** Wait for a quota reset; this attempt does not count. */
		async defer(id: string, token: string, until: Date, reason: string) {
			await db
				.update(emailOutbox)
				.set({
					status: 'queued',
					nextAttemptAt: until,
					lastError: reason,
					attempts: sql`greatest(${emailOutbox.attempts}, 1) - 1`,
					claimToken: null,
					lockedUntil: null
				})
				.where(mine(id, token));
		},

		/** Push every due email of a priority back to a quota reset, without claiming them. */
		async deferDue(priority: 0 | 1, until: Date, reason: string) {
			const [result] = await db
				.update(emailOutbox)
				.set({ nextAttemptAt: until, lastError: reason })
				.where(
					and(
						eq(emailOutbox.status, 'queued'),
						eq(emailOutbox.priority, priority),
						lte(emailOutbox.nextAttemptAt, ctx.now())
					)
				);
			return result.affectedRows;
		},

		async markFailed(id: string, token: string, error: string) {
			await db
				.update(emailOutbox)
				.set({
					status: 'failed',
					lastError: error.slice(0, 500),
					claimToken: null,
					lockedUntil: null,
					...wiped
				})
				.where(mine(id, token));
		},

		/**
		 * Housekeeping: unsent emails whose secret has expired are failed and wiped (a stale
		 * sign-in code is useless and should not sit in the database), and old rows are deleted.
		 */
		async tidy() {
			const now = ctx.now();
			const [expired] = await db
				.update(emailOutbox)
				.set({ status: 'failed', lastError: 'Expired before it could be sent', ...wiped })
				.where(
					and(
						inArray(emailOutbox.status, ['queued', 'sending']),
						isNotNull(emailOutbox.wipeAt),
						lte(emailOutbox.wipeAt, now)
					)
				);
			const [old] = await db
				.delete(emailOutbox)
				.where(
					and(
						inArray(emailOutbox.status, ['sent', 'failed']),
						lt(emailOutbox.updatedAt, new Date(now.getTime() - RETENTION_DAYS * DAY))
					)
				);
			return { expired: expired.affectedRows, deleted: old.affectedRows };
		}
	};
}

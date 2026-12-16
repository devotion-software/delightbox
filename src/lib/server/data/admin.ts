import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { newId, newInviteCode } from '../ids.ts';
import type { Context, Executor } from './context.ts';
import { NotFoundError, parseInput } from './errors.ts';
import { hashInviteCode } from './signup.ts';
import {
	adminAction,
	album,
	billingCustomer,
	contentReport,
	inviteCode,
	invoice,
	photo,
	photographer,
	user
} from './schema.ts';

// The platform admin (step 24). Deliberately unscoped: an admin looks across every account.
// Only /admin reaches it, after hooks.server.ts has checked the signed-in email against
// ADMIN_EMAILS. Every change is written to admin_action in the same transaction.

const DAY_MS = 24 * 3600_000;

/**
 * An emailed bill (no card) is due 14 days after it is sent, which is a day or so after it is
 * recorded: after this many days from recording it is overdue.
 */
const EMAIL_INVOICE_DAYS_FOR_ADMIN = 15;

const reasonSchema = z.string().trim().min(3, 'Give a reason').max(1000);

export type AdminTarget = { photographerId?: string; albumId?: string; reportId?: string };

async function record(
	db: Executor,
	ctx: Context,
	adminEmail: string,
	action: string,
	target: AdminTarget,
	reason: string | null
) {
	await db.insert(adminAction).values({
		id: newId(),
		adminEmail,
		action,
		photographerId: target.photographerId ?? null,
		albumId: target.albumId ?? null,
		reportId: target.reportId ?? null,
		reason,
		createdAt: ctx.now()
	});
}

export function adminFunctions(ctx: Context) {
	const { db } = ctx;

	const reasonOf = (reason: string) =>
		parseInput(z.object({ reason: reasonSchema }), { reason }).reason;

	return {
		/** Every account, newest first, with what the accounts list shows. */
		async accounts() {
			const rows = await db
				.select({
					id: photographer.id,
					businessName: photographer.businessName,
					slug: photographer.slug,
					email: user.email,
					createdAt: photographer.createdAt,
					suspendedAt: photographer.suspendedAt,
					hasCard: sql<boolean>`${billingCustomer.paymentMethodId} is not null`.mapWith(Boolean)
				})
				.from(photographer)
				.leftJoin(user, eq(user.id, photographer.userId))
				.leftJoin(billingCustomer, eq(billingCustomer.photographerId, photographer.id))
				.orderBy(desc(photographer.createdAt));
			const ids = rows.map((r) => r.id);
			if (ids.length === 0) return [];
			const overdueBefore = new Date(ctx.now().getTime() - EMAIL_INVOICE_DAYS_FOR_ADMIN * DAY_MS);
			const [stored, bills] = await Promise.all([
				db
					.select({
						id: photo.photographerId,
						bytes: sql<number>`coalesce(sum(${photo.originalBytes}), 0)`.mapWith(Number)
					})
					.from(photo)
					.where(and(inArray(photo.photographerId, ids), eq(photo.uploadStatus, 'ready')))
					.groupBy(photo.photographerId),
				db
					.select({
						id: invoice.photographerId,
						failed: sql<number>`sum(${invoice.status} in ('failed', 'action_required'))`.mapWith(
							Number
						),
						overdue:
							sql<number>`sum(${invoice.status} = 'open' and ${invoice.collection} = 'email' and ${invoice.createdAt} < ${overdueBefore})`.mapWith(
								Number
							),
						sendErrors:
							sql<number>`sum(${invoice.status} = 'pending' and ${invoice.lastError} is not null)`.mapWith(
								Number
							)
					})
					.from(invoice)
					.where(inArray(invoice.photographerId, ids))
					.groupBy(invoice.photographerId)
			]);
			const bytes = new Map(stored.map((s) => [s.id, s.bytes]));
			const billing = new Map(bills.map((b) => [b.id, b]));
			return rows.map((r) => ({
				...r,
				storedBytes: bytes.get(r.id) ?? 0,
				failedBills: billing.get(r.id)?.failed ?? 0,
				overdueBills: billing.get(r.id)?.overdue ?? 0,
				sendErrors: billing.get(r.id)?.sendErrors ?? 0
			}));
		},

		/** One account: who, its albums (sizes, no photos) and what admins did to it. */
		async account(photographerId: string) {
			const [me] = await db
				.select({
					id: photographer.id,
					businessName: photographer.businessName,
					slug: photographer.slug,
					email: user.email,
					createdAt: photographer.createdAt,
					suspendedAt: photographer.suspendedAt,
					suspendReason: photographer.suspendReason
				})
				.from(photographer)
				.leftJoin(user, eq(user.id, photographer.userId))
				.where(eq(photographer.id, photographerId));
			if (!me) throw new NotFoundError('Account');
			const [albums, actions] = await Promise.all([
				db
					.select({
						id: album.id,
						title: album.title,
						slug: album.slug,
						urlKey: album.urlKey,
						status: album.status,
						deletedAt: album.deletedAt,
						expiresAt: album.expiresAt,
						takenDownAt: album.takenDownAt,
						takedownReason: album.takedownReason
					})
					.from(album)
					.where(eq(album.photographerId, photographerId))
					.orderBy(desc(album.createdAt)),
				db
					.select()
					.from(adminAction)
					.where(eq(adminAction.photographerId, photographerId))
					.orderBy(desc(adminAction.createdAt))
					.limit(100)
			]);
			const sizes = await db
				.select({
					albumId: photo.albumId,
					photoCount: count(),
					bytes: sql<number>`coalesce(sum(${photo.originalBytes}), 0)`.mapWith(Number)
				})
				.from(photo)
				.where(and(eq(photo.photographerId, photographerId), eq(photo.uploadStatus, 'ready')))
				.groupBy(photo.albumId);
			const sizeOf = new Map(sizes.map((x) => [x.albumId, x]));
			return {
				...me,
				albums: albums.map((x) => ({
					...x,
					photoCount: sizeOf.get(x.id)?.photoCount ?? 0,
					bytes: sizeOf.get(x.id)?.bytes ?? 0
				})),
				actions
			};
		},

		async suspend(adminEmail: string, photographerId: string, reason: string) {
			const why = reasonOf(reason);
			await db.transaction(async (tx) => {
				const [result] = await tx
					.update(photographer)
					.set({ suspendedAt: ctx.now(), suspendReason: why })
					.where(and(eq(photographer.id, photographerId), isNull(photographer.suspendedAt)));
				if (result.affectedRows === 0) throw new NotFoundError('Account');
				await record(tx, ctx, adminEmail, 'suspend', { photographerId }, why);
			});
		},

		async unsuspend(adminEmail: string, photographerId: string, reason: string) {
			const why = reasonOf(reason);
			await db.transaction(async (tx) => {
				const [result] = await tx
					.update(photographer)
					.set({ suspendedAt: null, suspendReason: null })
					.where(and(eq(photographer.id, photographerId), isNotNull(photographer.suspendedAt)));
				if (result.affectedRows === 0) throw new NotFoundError('Account');
				await record(tx, ctx, adminEmail, 'unsuspend', { photographerId }, why);
			});
		},

		/**
		 * Account deletion by an admin (step 25): checks the reason, then records it once the
		 * account is gone (`remove`). The record keeps the account ID, never its name or email.
		 */
		async deleteAccount(
			adminEmail: string,
			photographerId: string,
			reason: string,
			remove: () => Promise<unknown>
		) {
			const why = reasonOf(reason);
			const [row] = await db
				.select({ id: photographer.id })
				.from(photographer)
				.where(eq(photographer.id, photographerId));
			if (!row) throw new NotFoundError('Account');
			await remove();
			await record(db, ctx, adminEmail, 'delete_account', { photographerId }, why);
		},

		async takeDown(adminEmail: string, albumId: string, reason: string, reportId?: string) {
			const why = reasonOf(reason);
			await db.transaction(async (tx) => {
				const [row] = await tx
					.select({ photographerId: album.photographerId })
					.from(album)
					.where(and(eq(album.id, albumId), isNull(album.takenDownAt)));
				if (!row) throw new NotFoundError('Album');
				await tx
					.update(album)
					.set({ takenDownAt: ctx.now(), takedownReason: why })
					.where(eq(album.id, albumId));
				await record(tx, ctx, adminEmail, 'take_down', { ...row, albumId, reportId }, why);
			});
		},

		async restoreAlbum(adminEmail: string, albumId: string, reason: string) {
			const why = reasonOf(reason);
			await db.transaction(async (tx) => {
				const [row] = await tx
					.select({ photographerId: album.photographerId })
					.from(album)
					.where(and(eq(album.id, albumId), isNotNull(album.takenDownAt)));
				if (!row) throw new NotFoundError('Album');
				await tx
					.update(album)
					.set({ takenDownAt: null, takedownReason: null })
					.where(eq(album.id, albumId));
				await record(tx, ctx, adminEmail, 'restore_album', { ...row, albumId }, why);
			});
		},

		/** Open reports first, then the latest resolved ones. */
		async reports() {
			const select = {
				id: contentReport.id,
				albumId: contentReport.albumId,
				photographerId: contentReport.photographerId,
				category: contentReport.category,
				details: contentReport.details,
				reporterEmail: contentReport.reporterEmail,
				status: contentReport.status,
				resolvedBy: contentReport.resolvedBy,
				resolvedAt: contentReport.resolvedAt,
				createdAt: contentReport.createdAt,
				albumTitle: album.title,
				businessName: photographer.businessName
			};
			const from = () =>
				db
					.select(select)
					.from(contentReport)
					.leftJoin(album, eq(album.id, contentReport.albumId))
					.leftJoin(photographer, eq(photographer.id, contentReport.photographerId));
			const [open, resolved] = await Promise.all([
				from().where(eq(contentReport.status, 'open')).orderBy(asc(contentReport.createdAt)),
				from()
					.where(eq(contentReport.status, 'resolved'))
					.orderBy(desc(contentReport.resolvedAt))
					.limit(50)
			]);
			return { open, resolved };
		},

		async report(reportId: string) {
			const [row] = await db
				.select({
					report: contentReport,
					albumTitle: album.title,
					albumTakenDownAt: album.takenDownAt,
					albumDeletedAt: album.deletedAt,
					businessName: photographer.businessName
				})
				.from(contentReport)
				.leftJoin(album, eq(album.id, contentReport.albumId))
				.leftJoin(photographer, eq(photographer.id, contentReport.photographerId))
				.where(eq(contentReport.id, reportId));
			if (!row) throw new NotFoundError('Report');
			return row;
		},

		async resolveReport(adminEmail: string, reportId: string, note: string) {
			const why = reasonOf(note);
			await db.transaction(async (tx) => {
				const [row] = await tx
					.select({
						photographerId: contentReport.photographerId,
						albumId: contentReport.albumId
					})
					.from(contentReport)
					.where(and(eq(contentReport.id, reportId), eq(contentReport.status, 'open')));
				if (!row) throw new NotFoundError('Report');
				await tx
					.update(contentReport)
					.set({ status: 'resolved', resolvedBy: adminEmail, resolvedAt: ctx.now() })
					.where(eq(contentReport.id, reportId));
				await record(tx, ctx, adminEmail, 'resolve_report', { ...row, reportId }, why);
			});
		},

		/**
		 * Admins see a reported album's photos only while its report is open, and each look is
		 * recorded (owner, step 24). Returns the album's owner for the photo lookup.
		 */
		async openReportedAlbum(adminEmail: string, reportId: string) {
			const [row] = await db
				.select({
					photographerId: contentReport.photographerId,
					albumId: contentReport.albumId
				})
				.from(contentReport)
				.where(and(eq(contentReport.id, reportId), eq(contentReport.status, 'open')));
			if (!row) throw new NotFoundError('Report');
			await record(db, ctx, adminEmail, 'view_reported_photos', { ...row, reportId }, null);
			return row;
		},

		/** Invite codes still usable, and the latest others. */
		invites() {
			return db
				.select({
					id: inviteCode.id,
					note: inviteCode.note,
					usesLeft: inviteCode.usesLeft,
					expiresAt: inviteCode.expiresAt,
					createdAt: inviteCode.createdAt,
					usable:
						sql<boolean>`${inviteCode.usesLeft} > 0 and ${inviteCode.expiresAt} > ${ctx.now()}`.mapWith(
							Boolean
						)
				})
				.from(inviteCode)
				.orderBy(desc(inviteCode.createdAt))
				.limit(100);
		},

		/** Makes an invite code. The code is returned once; only its hash is kept. */
		async createInvite(adminEmail: string, input: { uses: number; days: number; note: string }) {
			const v = parseInput(
				z.object({
					uses: z.number().int().min(1).max(1000),
					days: z.number().int().min(1).max(365),
					note: z.string().trim().max(200)
				}),
				input
			);
			const code = newInviteCode();
			const id = newId();
			const now = ctx.now();
			const expiresAt = new Date(now.getTime() + v.days * DAY_MS);
			await db.transaction(async (tx) => {
				await tx.insert(inviteCode).values({
					id,
					codeHash: hashInviteCode(code),
					usesLeft: v.uses,
					expiresAt,
					note: v.note || null
				});
				await record(tx, ctx, adminEmail, 'create_invite', {}, v.note || null);
			});
			return { id, code, expiresAt };
		},

		async revokeInvite(adminEmail: string, inviteId: string) {
			await db.transaction(async (tx) => {
				const [result] = await tx
					.update(inviteCode)
					.set({ usesLeft: 0 })
					.where(and(eq(inviteCode.id, inviteId), gt(inviteCode.usesLeft, 0)));
				if (result.affectedRows === 0) throw new NotFoundError('Invite');
				await record(tx, ctx, adminEmail, 'revoke_invite', {}, inviteId);
			});
		},

		/** The latest admin actions across the platform. */
		log(limit = 200) {
			return db.select().from(adminAction).orderBy(desc(adminAction.createdAt)).limit(limit);
		},

		/** Counts for the admin home page. */
		async summary() {
			const overdueBefore = new Date(ctx.now().getTime() - EMAIL_INVOICE_DAYS_FOR_ADMIN * DAY_MS);
			const [[reports], [accounts], [failed], [overdue]] = await Promise.all([
				db.select({ n: count() }).from(contentReport).where(eq(contentReport.status, 'open')),
				db.select({ n: count() }).from(photographer),
				db
					.select({ n: count() })
					.from(invoice)
					.where(inArray(invoice.status, ['failed', 'action_required'])),
				db
					.select({ n: count() })
					.from(invoice)
					.where(
						and(
							eq(invoice.status, 'open'),
							eq(invoice.collection, 'email'),
							lt(invoice.createdAt, overdueBefore)
						)
					)
			]);
			return {
				openReports: reports.n,
				accounts: accounts.n,
				failedBills: failed.n,
				overdueBills: overdue.n
			};
		}
	};
}

const reportInput = z.object({
	category: z.enum(['illegal', 'child_safety', 'copyright', 'privacy', 'other']),
	details: z.string().trim().min(10, 'Tell us a little more (at least 10 characters)').max(2000),
	reporterEmail: z.union([z.literal(''), z.email().max(320)]).optional()
});

/**
 * A visitor reports a gallery (step 24). Unscoped: visitors have no account. The album comes
 * from a gallery the server found by its key, never from the request.
 */
export function contentReportFunctions(ctx: Context) {
	return {
		async create(
			gallery: { albumId: string; photographerId: string },
			input: z.input<typeof reportInput>
		) {
			const v = parseInput(reportInput, input);
			const id = newId();
			await ctx.db.insert(contentReport).values({
				id,
				albumId: gallery.albumId,
				photographerId: gallery.photographerId,
				category: v.category,
				details: v.details,
				reporterEmail: v.reporterEmail || null,
				createdAt: ctx.now()
			});
			return id;
		}
	};
}

import { createHash } from 'node:crypto';
import { and, eq, gt, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { newInviteCode, normaliseInviteCode } from '../ids.ts';
import type { Context } from './context.ts';
import { parseInput } from './errors.ts';
import { createPhotographer } from './photographer.ts';
import { inviteCode, photographer, signupClaim, user } from './schema.ts';

// Sign-up by invite (docs/DECISIONS.md). Not scoped to a photographer: these run before one
// exists. Invite codes have about 60 bits of randomness and guesses are rate limited, so a
// plain SHA-256 is enough to store them (rule 4: secrets stored hashed).

const DAY = 86_400_000;
/** How long someone has to type their emailed code after giving a valid invite. */
export const CLAIM_MINUTES = 30;

export const hashInviteCode = (code: string) =>
	createHash('sha256').update(normaliseInviteCode(code)).digest('hex');

const emailSchema = z.email().max(254);
const normalise = (email: string) => email.trim().toLowerCase();

export function signupFunctions(ctx: Context) {
	const db = ctx.db;

	async function validInvite(code: string) {
		const [row] = await db
			.select({ id: inviteCode.id })
			.from(inviteCode)
			.where(
				and(
					eq(inviteCode.codeHash, hashInviteCode(code)),
					gt(inviteCode.usesLeft, 0),
					gt(inviteCode.expiresAt, ctx.now())
				)
			);
		return row ?? null;
	}

	/** A claim whose invite is still to be used (null if none or expired). */
	async function liveClaim(email: string) {
		const [row] = await db
			.select()
			.from(signupClaim)
			.where(and(eq(signupClaim.email, normalise(email)), gt(signupClaim.expiresAt, ctx.now())));
		return row ?? null;
	}

	return {
		/** Owner tool (npm run invite). Returns the code: it is shown once and never stored. */
		async createInvite(input: { uses: number; days: number; note?: string }) {
			const { uses, days, note } = parseInput(
				z.strictObject({
					uses: z.int().min(1).max(1000),
					days: z.int().min(1).max(365),
					note: z.string().trim().max(200).optional()
				}),
				input
			);
			const code = newInviteCode();
			await db.insert(inviteCode).values({
				codeHash: hashInviteCode(code),
				usesLeft: uses,
				expiresAt: new Date(ctx.now().getTime() + days * DAY),
				note
			});
			return { code, expiresAt: new Date(ctx.now().getTime() + days * DAY) };
		},

		/**
		 * Step 1 of sign-up: checks the invite and remembers it against the email. Returns false
		 * for a wrong, used-up or expired invite. The invite is only used when the account is
		 * created, so someone who never types their emailed code does not use it up.
		 */
		async start(input: { email: string; inviteCode: string; businessName: string }) {
			const values = parseInput(
				z.strictObject({
					email: emailSchema,
					inviteCode: z.string().trim().min(1).max(40),
					businessName: z.string().trim().min(1).max(120)
				}),
				{ ...input, email: normalise(input.email ?? '') }
			);
			const invite = await validInvite(values.inviteCode);
			if (!invite) return false;
			const expiresAt = new Date(ctx.now().getTime() + CLAIM_MINUTES * 60_000);
			await db
				.insert(signupClaim)
				.values({
					email: values.email,
					inviteCodeId: invite.id,
					businessName: values.businessName,
					expiresAt
				})
				.onDuplicateKeyUpdate({
					set: {
						inviteCodeId: invite.id,
						businessName: values.businessName,
						expiresAt,
						inviteTakenAt: null
					}
				});
			return true;
		},

		/** Whether a sign-in code may be sent: an account exists, or a sign-up is in progress. */
		async mayReceiveCode(email: string) {
			const [existing] = await db
				.select({ id: user.id })
				.from(user)
				.where(eq(user.email, normalise(email)));
			return Boolean(existing) || Boolean(await liveClaim(email));
		},

		/**
		 * Just before Better Auth creates a user: takes one use of the claimed invite, atomically.
		 * False means no account may be created for this email.
		 */
		async takeInvite(email: string) {
			const claim = await liveClaim(email);
			if (!claim) return false;
			if (claim.inviteTakenAt) return true; // already taken on an earlier attempt
			return db.transaction(async (tx) => {
				const [taken] = await tx
					.update(inviteCode)
					.set({ usesLeft: sql`${inviteCode.usesLeft} - 1` })
					.where(
						and(
							eq(inviteCode.id, claim.inviteCodeId),
							gt(inviteCode.usesLeft, 0),
							gt(inviteCode.expiresAt, ctx.now())
						)
					);
				if (taken.affectedRows !== 1) return false;
				await tx
					.update(signupClaim)
					.set({ inviteTakenAt: ctx.now() })
					.where(eq(signupClaim.id, claim.id));
				return true;
			});
		},

		/**
		 * The user's photographer ID, creating the photographer from their claim if this is the
		 * end of sign-up. Called after Better Auth creates the user, and again on each request as
		 * a repair if that step failed. Null: a user with no account and no claim.
		 */
		async photographerForUser(userId: string, email: string): Promise<string | null> {
			const [existing] = await db
				.select({ id: photographer.id })
				.from(photographer)
				.where(eq(photographer.userId, userId));
			if (existing) return existing.id;

			const [claim] = await db
				.select()
				.from(signupClaim)
				.where(and(eq(signupClaim.email, normalise(email)), isNotNull(signupClaim.inviteTakenAt)));
			if (!claim) return null;

			const created = await createPhotographer(ctx, {
				businessName: claim.businessName,
				userId
			});
			await db.delete(signupClaim).where(eq(signupClaim.id, claim.id));
			return created.id;
		},

		/** Deletes expired claims whose invite was never taken. */
		async purgeExpired() {
			const [result] = await db
				.delete(signupClaim)
				.where(and(lte(signupClaim.expiresAt, ctx.now()), isNull(signupClaim.inviteTakenAt)));
			return result.affectedRows;
		}
	};
}

import { and, eq, gt, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { sameHash } from '../secrets.ts';
import type { Context } from './context.ts';
import { album, albumInvite, clientCode, clientSession } from './schema.ts';

// Client side of album access (step 13). Deliberately unscoped: clients have no account. Every
// function starts from an album ID that the server found by the gallery key (or a token hash),
// never from an ID the client sent.

/** A wrong code this many times and it stops working; the client asks for a new one. */
export const CODE_ATTEMPTS = 5;

export type SessionInput = {
	albumId: string;
	photographerId: string;
	accessVersion: number;
	via: 'pin' | 'password' | 'email' | 'link';
	tokenHash: string;
	expiresAt: Date;
	invite?: { id: string; email: string };
};

const live = and(eq(album.status, 'published'), isNull(album.deletedAt));

export function clientAccessFunctions(ctx: Context) {
	const { db } = ctx;

	async function findInvite(albumId: string, email: string) {
		const [row] = await db
			.select({ id: albumInvite.id, email: albumInvite.email })
			.from(albumInvite)
			.where(and(eq(albumInvite.albumId, albumId), eq(albumInvite.email, email)));
		if (!row) return null;
		return row;
	}

	return {
		/** The album's PIN and password hashes, for checking what a client typed. */
		async secrets(albumId: string) {
			const [row] = await db
				.select({ pinHash: album.pinHash, passwordHash: album.passwordHash })
				.from(album)
				.where(and(eq(album.id, albumId), live));
			if (!row) return null;
			return row;
		},

		/** The gallery key behind a private invite link, if the link is current and switched on. */
		async keyForInviteLink(tokenHash: string) {
			const [row] = await db
				.select({ urlKey: album.urlKey })
				.from(album)
				.where(
					and(
						eq(album.inviteLinkTokenHash, tokenHash),
						eq(album.inviteLinkEnabled, true),
						eq(album.accessMode, 'invite_link'),
						live
					)
				);
			if (!row) return null;
			return row.urlKey;
		},

		async startSession(s: SessionInput) {
			await db.insert(clientSession).values({
				photographerId: s.photographerId,
				albumId: s.albumId,
				tokenHash: s.tokenHash,
				accessVersion: s.accessVersion,
				via: s.via,
				inviteId: s.invite?.id ?? null,
				email: s.invite?.email ?? null,
				expiresAt: s.expiresAt,
				createdAt: ctx.now()
			});
		},

		/** A session for this album that is unexpired and made under its current access rules. */
		async findSession(albumId: string, tokenHash: string, accessVersion: number) {
			const [row] = await db
				.select({ id: clientSession.id, via: clientSession.via, email: clientSession.email })
				.from(clientSession)
				.where(
					and(
						eq(clientSession.tokenHash, tokenHash),
						eq(clientSession.albumId, albumId),
						eq(clientSession.accessVersion, accessVersion),
						gt(clientSession.expiresAt, ctx.now())
					)
				);
			if (!row) return null;
			return row;
		},

		/** Signing out of one album on this browser. */
		async endSession(tokenHash: string) {
			await db.delete(clientSession).where(eq(clientSession.tokenHash, tokenHash));
		},

		findInvite,

		/** Replaces any earlier code for this invite: only the newest works. */
		async saveCode(inviteId: string, codeHash: string, expiresAt: Date) {
			await db
				.insert(clientCode)
				.values({ inviteId, codeHash, expiresAt, attempts: 0, createdAt: ctx.now() })
				.onDuplicateKeyUpdate({ set: { codeHash, expiresAt, attempts: 0, createdAt: ctx.now() } });
		},

		/**
		 * Checks a typed code for an invited address. Every check uses up a try, right or wrong;
		 * a right code is used up. Returns the invite, or null.
		 */
		async useCode(albumId: string, email: string, codeHash: string) {
			const invite = await findInvite(albumId, email);
			if (!invite) return null;
			const now = ctx.now();
			const [taken] = await db
				.update(clientCode)
				.set({ attempts: sql`${clientCode.attempts} + 1` })
				.where(
					and(
						eq(clientCode.inviteId, invite.id),
						gt(clientCode.expiresAt, now),
						lt(clientCode.attempts, CODE_ATTEMPTS)
					)
				);
			if (taken.affectedRows === 0) return null;
			const [code] = await db
				.select({ id: clientCode.id, codeHash: clientCode.codeHash })
				.from(clientCode)
				.where(eq(clientCode.inviteId, invite.id));
			if (!code || !sameHash(code.codeHash, codeHash)) return null;
			await db.delete(clientCode).where(eq(clientCode.id, code.id));
			return invite;
		},

		/** Housekeeping: expired sessions, and codes that expired or ran out of tries. */
		async purgeExpired() {
			const now = ctx.now();
			const [sessions] = await db.delete(clientSession).where(lte(clientSession.expiresAt, now));
			const [codes] = await db
				.delete(clientCode)
				.where(or(lte(clientCode.expiresAt, now), sql`${clientCode.attempts} >= ${CODE_ATTEMPTS}`));
			return { sessions: sessions.affectedRows, codes: codes.affectedRows };
		}
	};
}

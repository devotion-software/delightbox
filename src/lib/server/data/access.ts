import { and, asc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { normaliseEmail } from '../limits.ts';
import { digitsOnly, hashSecret, newToken, sha256, sixDigits } from '../secrets.ts';
import { requireAlbum } from './albums.ts';
import { owned, type Context } from './context.ts';
import { InvalidInputError, NotFoundError, parseInput } from './errors.ts';
import { album, albumInvite } from './schema.ts';

// Who can open an album (step 13), for its photographer. Secrets arrive in plain text, are
// hashed here and never leave again: a new PIN or invite link is returned once, to show once.

export const ACCESS_MODES = [
	'share_link',
	'pin',
	'password',
	'invite_emails',
	'invite_link'
] as const;
export type AccessMode = (typeof ACCESS_MODES)[number];

/** An album can list at most this many invited addresses. */
export const MAX_INVITES = 500;

const accessInput = z.strictObject({
	mode: z.enum(ACCESS_MODES),
	/** A PIN the photographer chose. Without one, a PIN is generated if needed. */
	pin: z
		.string()
		.transform(digitsOnly)
		.pipe(z.string().regex(/^\d{6}$/, 'A PIN is 6 digits'))
		.optional(),
	/** Replace the current PIN with a generated one. */
	newPin: z.boolean().optional(),
	password: z
		.string()
		.min(8, 'Use at least 8 characters')
		.max(100, 'Use at most 100 characters')
		.optional()
});

const emailList = z
	.array(z.string().trim().pipe(z.email('Not an email address')).transform(normaliseEmail))
	.min(1)
	.max(MAX_INVITES);

export function accessFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;
	const mine = (albumId: string) => and(eq(album.id, albumId), owned(album, photographerId));
	/** Every change to who can get in signs all clients out (their sessions name the old version). */
	const bump = { accessVersion: sql`${album.accessVersion} + 1` };

	async function listInvites(albumId: string) {
		await requireAlbum(db, photographerId, albumId);
		return db
			.select({ id: albumInvite.id, email: albumInvite.email, createdAt: albumInvite.createdAt })
			.from(albumInvite)
			.where(and(eq(albumInvite.albumId, albumId), owned(albumInvite, photographerId)))
			.orderBy(asc(albumInvite.email));
	}

	return {
		/** The album's access settings, without any secret. */
		async get(albumId: string) {
			const a = await requireAlbum(db, photographerId, albumId);
			return {
				mode: a.accessMode,
				pinSet: a.pinHash !== null,
				passwordSet: a.passwordHash !== null,
				inviteLinkSet: a.inviteLinkTokenHash !== null,
				inviteLinkEnabled: a.inviteLinkEnabled && a.inviteLinkTokenHash !== null,
				invites: await listInvites(albumId)
			};
		},

		/**
		 * Choose how clients get in. Returns a new PIN or invite link token when one was made, to
		 * show once. Changing the mode or a secret signs every client out; saving the same
		 * settings again does not.
		 */
		async set(albumId: string, input: z.input<typeof accessInput>) {
			const v = parseInput(accessInput, input);
			const a = await requireAlbum(db, photographerId, albumId);
			if (v.pin !== undefined && v.mode !== 'pin')
				throw new InvalidInputError('A PIN is only for PIN access');
			if (v.password !== undefined && v.mode !== 'password')
				throw new InvalidInputError('A password is only for password access');

			const changes: Partial<typeof album.$inferInsert> = {};
			let pin: string | undefined;
			let inviteToken: string | undefined;
			if (v.mode === 'pin' && (v.pin || v.newPin || !a.pinHash)) {
				pin = v.pin ?? sixDigits();
				changes.pinHash = await hashSecret(pin);
			}
			if (v.mode === 'password') {
				if (v.password) changes.passwordHash = await hashSecret(v.password);
				else if (!a.passwordHash)
					throw new InvalidInputError('Choose a password', [
						{ path: ['password'], message: 'Choose a password' }
					]);
			}
			if (v.mode === 'invite_link' && !(a.inviteLinkTokenHash && a.inviteLinkEnabled)) {
				inviteToken = newToken();
				changes.inviteLinkTokenHash = sha256(inviteToken);
				changes.inviteLinkEnabled = true;
			}
			if (v.mode !== a.accessMode) changes.accessMode = v.mode;
			// Invite-only albums cannot be on the portfolio (owner, 18 Dec 2026).
			if ((v.mode === 'invite_emails' || v.mode === 'invite_link') && a.portfolioPosition !== null)
				changes.portfolioPosition = null;
			if (Object.keys(changes).length > 0)
				await db
					.update(album)
					.set({ ...changes, ...bump })
					.where(mine(albumId));
			return { pin, inviteToken };
		},

		/** A new private link. The old one stops working and everyone who used it is signed out. */
		async newInviteLink(albumId: string) {
			await requireAlbum(db, photographerId, albumId);
			const token = newToken();
			await db
				.update(album)
				.set({ inviteLinkTokenHash: sha256(token), inviteLinkEnabled: true, ...bump })
				.where(mine(albumId));
			return token;
		},

		/** Switches the private link off (a new one can be made later). Signs its users out. */
		async disableInviteLink(albumId: string) {
			await requireAlbum(db, photographerId, albumId);
			await db
				.update(album)
				.set({ inviteLinkEnabled: false, ...bump })
				.where(mine(albumId));
		},

		listInvites,

		/** Adds addresses; ones already listed are skipped. Returns the whole list. */
		async addInvites(albumId: string, emails: string[]) {
			const list = [...new Set(parseInput(emailList, emails))];
			const current = await listInvites(albumId);
			const known = new Set(current.map((i) => i.email));
			const fresh = list.filter((e) => !known.has(e));
			if (current.length + fresh.length > MAX_INVITES)
				throw new InvalidInputError(`An album can have at most ${MAX_INVITES} invited addresses`);
			if (fresh.length > 0)
				await db
					.insert(albumInvite)
					.values(fresh.map((email) => ({ photographerId, albumId, email, createdAt: ctx.now() })))
					.onDuplicateKeyUpdate({ set: { email: sql`${albumInvite.email}` } });
			return listInvites(albumId);
		},

		/** Removes an address. Its sessions and codes go too, so that person is signed out. */
		async removeInvite(albumId: string, inviteId: string) {
			await requireAlbum(db, photographerId, albumId);
			const [result] = await db
				.delete(albumInvite)
				.where(
					and(
						eq(albumInvite.id, inviteId),
						eq(albumInvite.albumId, albumId),
						owned(albumInvite, photographerId)
					)
				);
			if (result.affectedRows === 0) throw new NotFoundError('Invite');
		}
	};
}

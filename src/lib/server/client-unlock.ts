import { ORIGIN } from '$app/env/private';
import { z } from 'zod';
import { brandFor } from './branding.ts';
import { clientAccess } from './data/index.ts';
import { sendEmail } from './email/index.ts';
import { clientCodeEmail } from './email/templates.ts';
import { accessFor, CLIENT_SESSION_DAYS, sessionCookie, type GalleryEvent } from './gallery-api.ts';
import { galleryPath, type Gallery } from './gallery-access.ts';
import { normaliseEmail } from './limits.ts';
import { checkLimit } from './rate-limit.ts';
import { digitsOnly, newToken, sha256, sixDigits, verifySecret } from './secrets.ts';
import { reportError } from './report-error.ts';

// Clients unlocking a protected gallery (step 13). Used by the gallery page's forms and the
// client API alike, so both follow the same rules. Every guess is rate-limited per album and
// IP, and per album across all IPs (CLAUDE.md rule 4). Wrong answers all look the same.

export const CODE_MINUTES = 10;
const DAY = 24 * 60 * 60 * 1000;

export type UnlockOutcome =
	| { ok: true }
	/** Wrong PIN, password or code; or this album does not take that kind of answer. */
	| { ok: false; error: 'wrong' }
	| { ok: false; error: 'missing' }
	| { ok: false; error: 'invalid_email' }
	| { ok: false; error: 'limited'; retryAfterSeconds: number };

const wrong = { ok: false, error: 'wrong' } as const;
const limited = (o: { retryAfterSeconds: number }) =>
	({ ok: false, error: 'limited', retryAfterSeconds: o.retryAfterSeconds }) as const;

/** Starts a 30-day session for this album on this browser. */
export async function startSession(
	event: Pick<GalleryEvent, 'cookies'>,
	gallery: Gallery,
	key: string,
	via: 'pin' | 'password' | 'email' | 'link',
	invite?: { id: string; email: string }
) {
	const token = newToken();
	const expiresAt = new Date(Date.now() + CLIENT_SESSION_DAYS * DAY);
	await clientAccess.startSession({
		albumId: gallery.albumId,
		photographerId: gallery.photographerId,
		accessVersion: gallery.accessVersion,
		via,
		tokenHash: sha256(token),
		expiresAt,
		invite
	});
	event.cookies.set(sessionCookie(key), token, {
		path: '/',
		httpOnly: true,
		sameSite: 'lax',
		expires: expiresAt
	});
}

/** Finds the locked gallery; the outcome is final when it is not locked. */
async function lockedGallery(event: GalleryEvent, key: string) {
	const access = await accessFor(event, key);
	if (access.status === 'open') return { done: { ok: true } as const };
	if (access.status === 'missing') return { done: { ok: false, error: 'missing' } as const };
	if (access.status === 'limited') return { done: limited(access) };
	return { gallery: access.gallery };
}

const guessLimit = (event: GalleryEvent, albumId: string) =>
	checkLimit('albumSecretGuess', {
		albumIp: `${albumId}|${event.getClientAddress()}`,
		album: albumId
	});

/** A PIN or password typed on the locked page. */
export async function unlockWithSecret(
	event: GalleryEvent,
	key: string,
	input: { pin?: string; password?: string }
): Promise<UnlockOutcome> {
	const found = await lockedGallery(event, key);
	if (found.done) return found.done;
	const { gallery } = found;
	const outcome = await guessLimit(event, gallery.albumId);
	if (!outcome.allowed) return limited(outcome);

	const secrets = await clientAccess.secrets(gallery.albumId);
	let right = false;
	if (gallery.accessMode === 'pin' && input.pin !== undefined)
		right = await verifySecret(digitsOnly(input.pin).slice(0, 20), secrets?.pinHash ?? null);
	if (gallery.accessMode === 'password' && input.password !== undefined)
		right = await verifySecret(input.password.slice(0, 200), secrets?.passwordHash ?? null);
	if (!right) return wrong;
	await startSession(event, gallery, key, gallery.accessMode === 'pin' ? 'pin' : 'password');
	return { ok: true };
}

const emailSchema = z.string().trim().max(254).pipe(z.email()).transform(normaliseEmail);

/**
 * An invited client asks for a code. The answer is the same whether or not the address is on
 * the list, so the list cannot be found out; only listed addresses get an email.
 */
export async function requestCode(
	event: GalleryEvent,
	key: string,
	rawEmail: string
): Promise<UnlockOutcome> {
	const email = emailSchema.safeParse(rawEmail);
	if (!email.success) return { ok: false, error: 'invalid_email' };
	const found = await lockedGallery(event, key);
	if (found.done) return found.done;
	const { gallery } = found;
	const outcome = await checkLimit('inviteCodeRequest', {
		email: email.data,
		ip: event.getClientAddress()
	});
	if (!outcome.allowed) return limited(outcome);
	if (gallery.accessMode !== 'invite_emails') return { ok: true };

	// Answer before looking the address up: the lookup, the saved code and the email take
	// time only for invited addresses, which would show who is invited.
	void emailCodeIfInvited(gallery, email.data).catch((error: unknown) =>
		reportError(error, { source: 'access', doing: 'code email' })
	);
	return { ok: true };
}

async function emailCodeIfInvited(gallery: Gallery, email: string) {
	const invite = await clientAccess.findInvite(gallery.albumId, email);
	if (!invite) return;
	const code = sixDigits();
	const expiresAt = new Date(Date.now() + CODE_MINUTES * 60_000);
	await clientAccess.saveCode(invite.id, sha256(code), expiresAt);
	await sendEmail({
		kind: 'client_code',
		priority: 0,
		to: invite.email,
		...clientCodeEmail({
			brand: brandFor(gallery, ORIGIN),
			studio: gallery.businessName,
			album: gallery.title,
			code,
			minutes: CODE_MINUTES
		}),
		wipeAt: expiresAt,
		photographerId: gallery.photographerId
	});
}

/** An invited client types the emailed code. */
export async function verifyCode(
	event: GalleryEvent,
	key: string,
	rawEmail: string,
	rawCode: string
): Promise<UnlockOutcome> {
	const email = emailSchema.safeParse(rawEmail);
	if (!email.success) return { ok: false, error: 'invalid_email' };
	const found = await lockedGallery(event, key);
	if (found.done) return found.done;
	const { gallery } = found;
	const outcome = await guessLimit(event, gallery.albumId);
	if (!outcome.allowed) return limited(outcome);
	if (gallery.accessMode !== 'invite_emails') return wrong;

	const code = digitsOnly(rawCode);
	if (!/^\d{6}$/.test(code)) return wrong;
	const invite = await clientAccess.useCode(gallery.albumId, email.data, sha256(code));
	if (!invite) return wrong;
	await startSession(event, gallery, key, 'email', invite);
	return { ok: true };
}

export const pathOf = (gallery: Gallery, key: string) =>
	galleryPath(gallery.studioSlug, gallery.slug, key);

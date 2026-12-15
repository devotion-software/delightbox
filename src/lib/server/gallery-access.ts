import type { DataLayer } from './data/layer.ts';
import type { LimitOutcome } from './limits.ts';
import { sha256 } from './secrets.ts';

// Whether a visitor may open a client gallery (CLAUDE.md rule 2: checked on the server before
// any link is issued). Share-link albums are open to anyone with the address. Other modes need
// a client session for that album (client-unlock.ts), or the photographer who owns it.

export type Gallery = NonNullable<Awaited<ReturnType<DataLayer['findGalleryByKey']>>>;
export type LockedMode = Exclude<Gallery['accessMode'], 'share_link'>;

export type GalleryAccess =
	/** `email`: the invited client's confirmed address, when their session has one. */
	| { status: 'open'; gallery: Gallery; email: string | null }
	/**
	 * Exists, but this visitor has not unlocked it. The gallery is for the server's own use
	 * (unlocking); pages must show only the mode and the studio name.
	 */
	| { status: 'locked'; mode: LockedMode; gallery: Gallery }
	/** Unknown key, draft, deleted or expired: all look the same. */
	| { status: 'missing' }
	| { status: 'limited'; retryAfterSeconds: number };

export type AccessDeps = {
	findGalleryByKey: DataLayer['findGalleryByKey'];
	findSession: DataLayer['clientAccess']['findSession'];
	/** Counts one attempt against a limit (rate-limit.ts checkLimit). */
	limit: (name: 'galleryView' | 'galleryKeyGuess', ip: string) => Promise<LimitOutcome>;
};

export type Visitor = {
	ip: string;
	/** The signed-in photographer, if any: owners can always open their own galleries. */
	photographerId: string | null;
	/** This album's client session cookie, if the browser has one. */
	sessionToken: string | undefined;
};

export async function galleryAccess(
	deps: AccessDeps,
	key: string,
	visitor: Visitor
): Promise<GalleryAccess> {
	const browsing = await deps.limit('galleryView', visitor.ip);
	if (!browsing.allowed)
		return { status: 'limited', retryAfterSeconds: browsing.retryAfterSeconds };

	const gallery = await deps.findGalleryByKey(key);
	if (!gallery) {
		// Only misses count as guesses, so browsing real galleries never trips this.
		const guess = await deps.limit('galleryKeyGuess', visitor.ip);
		if (!guess.allowed) return { status: 'limited', retryAfterSeconds: guess.retryAfterSeconds };
		return { status: 'missing' };
	}
	if (visitor.sessionToken) {
		const session = await deps.findSession(
			gallery.albumId,
			sha256(visitor.sessionToken),
			gallery.accessVersion
		);
		if (session) return { status: 'open', gallery, email: session.email };
	}
	if (gallery.accessMode === 'share_link') return { status: 'open', gallery, email: null };
	if (visitor.photographerId === gallery.photographerId)
		return { status: 'open', gallery, email: null };
	return { status: 'locked', mode: gallery.accessMode, gallery };
}

/** The gallery's public address (docs/DECISIONS.md: readable but not guessable). */
export const galleryPath = (studioSlug: string, albumSlug: string, urlKey: string) =>
	`/${studioSlug}/${albumSlug}-${urlKey}`;

/** The private invite link's address. */
export const inviteLinkPath = (token: string) => `/i/${token}`;

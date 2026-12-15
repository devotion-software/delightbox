import type { DataLayer } from './data/layer.ts';
import type { LimitOutcome } from './limits.ts';

// Whether a visitor may open a client gallery (CLAUDE.md rule 2: checked on the server before
// any link is issued). Step 13 adds the unlocking of PIN, password and invite-only albums.

export type Gallery = NonNullable<Awaited<ReturnType<DataLayer['findGalleryByKey']>>>;

export type GalleryAccess =
	| { status: 'open'; gallery: Gallery }
	/** Exists, but this visitor has not unlocked it. Gives no gallery details away. */
	| { status: 'locked'; mode: Exclude<Gallery['accessMode'], 'share_link'> }
	/** Unknown key, draft, deleted or expired: all look the same. */
	| { status: 'missing' }
	| { status: 'limited'; retryAfterSeconds: number };

export type AccessDeps = {
	findGalleryByKey: DataLayer['findGalleryByKey'];
	/** Counts one attempt against a limit (rate-limit.ts checkLimit). */
	limit: (name: 'galleryView' | 'galleryKeyGuess', ip: string) => Promise<LimitOutcome>;
};

export async function galleryAccess(
	deps: AccessDeps,
	key: string,
	ip: string
): Promise<GalleryAccess> {
	const browsing = await deps.limit('galleryView', ip);
	if (!browsing.allowed)
		return { status: 'limited', retryAfterSeconds: browsing.retryAfterSeconds };

	const gallery = await deps.findGalleryByKey(key);
	if (!gallery) {
		// Only misses count as guesses, so browsing real galleries never trips this.
		const guess = await deps.limit('galleryKeyGuess', ip);
		if (!guess.allowed) return { status: 'limited', retryAfterSeconds: guess.retryAfterSeconds };
		return { status: 'missing' };
	}
	if (gallery.accessMode !== 'share_link') return { status: 'locked', mode: gallery.accessMode };
	return { status: 'open', gallery };
}

/** The gallery's public address (docs/DECISIONS.md: readable but not guessable). */
export const galleryPath = (studioSlug: string, albumSlug: string, urlKey: string) =>
	`/${studioSlug}/${albumSlug}-${urlKey}`;

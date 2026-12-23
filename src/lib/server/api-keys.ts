import type { RequestEvent } from '@sveltejs/kit';
import { apiError } from './auth/access.ts';
import { findApiKey, forPhotographer, NotFoundError } from './data/index.ts';
import { randomString } from './ids.ts';
import { tooManyRequests } from './limits.ts';
import { checkLimit } from './rate-limit.ts';
import { sha256 } from './secrets.ts';

// API keys (owner, 22 Dec 2026): a photographer's own website lists their albums and fetches
// photos from its server, like ShootProof's API. A key reads; it never changes anything, and
// reaches only the endpoints listed here, so a new endpoint is out of reach until added.

const PREFIX = 'dbx_';
const TOKEN = /^dbx_[0-9a-z]{32}$/;
const ID = '[0-9a-z]{25}';

const READABLE = [
	/^\/api\/v1\/albums$/,
	new RegExp(`^/api/v1/albums/(${ID})$`),
	new RegExp(`^/api/v1/albums/(${ID})/(?:folders|photos|categories)$`),
	new RegExp(`^/api/v1/albums/(${ID})/photos/${ID}/original$`),
	/^\/api\/v1\/categories$/,
	/^\/api\/v1\/me\/portfolio$/
];

/** What a key may ask for: null when it may not, else the album it names (if any). */
export function keyMayRead(method: string, path: string): { albumId: string | null } | null {
	if (method !== 'GET' && method !== 'HEAD') return null;
	for (const pattern of READABLE) {
		const match = pattern.exec(path);
		if (match) return { albumId: match[1] ?? null };
	}
	return null;
}

/** A new key and what is stored of it. The key itself is shown once. */
export function newApiKey() {
	const token = PREFIX + randomString(32);
	return { token, tokenHash: sha256(token), lastFour: token.slice(-4) };
}

/** The API key a request carries, if any. Sign-in tokens never start with dbx_. */
export function apiKeyIn(headers: Headers) {
	const token = /^Bearer\s+(\S+)$/i.exec(headers.get('authorization') ?? '')?.[1];
	return token?.startsWith(PREFIX) ? token : null;
}

/**
 * Checks a request made with an API key, for a private API path. Returns the photographer it
 * acts for, or the response that refuses it.
 */
export async function photographerForKey(
	event: Pick<RequestEvent, 'request' | 'url' | 'getClientAddress'>,
	token: string
): Promise<{ photographerId: string } | Response> {
	const key = TOKEN.test(token) ? await findApiKey(sha256(token)) : null;
	if (!key) {
		// Only wrong keys count, so a guesser cannot lock out a working site behind the same IP.
		const guess = await checkLimit('apiKeyGuess', { ip: event.getClientAddress() });
		return guess.allowed ? apiError(401, 'invalid_api_key') : tooManyRequests(guess);
	}
	const limit = await checkLimit('apiKeyUse', { key: key.id });
	if (!limit.allowed) return tooManyRequests(limit);

	const allowed = keyMayRead(event.request.method, event.url.pathname);
	if (!allowed) return apiError(403, 'not_for_api_keys');
	if (allowed.albumId) {
		// An album Delightbox took down must not live on through a website.
		try {
			const album = await forPhotographer(key.photographerId).albums.get(allowed.albumId);
			if (album.takenDownAt) return apiError(404, 'not_found');
		} catch (error) {
			if (error instanceof NotFoundError) return apiError(404, 'not_found');
			throw error;
		}
	}
	return { photographerId: key.photographerId };
}

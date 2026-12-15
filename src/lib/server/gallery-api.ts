import type { RequestEvent } from '@sveltejs/kit';
import { apiError } from './auth/access.ts';
import { clientAccess, findGalleryByKey } from './data/index.ts';
import { galleryAccess, type Gallery } from './gallery-access.ts';
import { tooManyRequests } from './limits.ts';
import { checkLimit } from './rate-limit.ts';

/** Client galleries are never cached by shared caches or indexed by search engines. */
export const GALLERY_HEADERS = { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' };

/** Client sessions last this long (docs/DECISIONS.md). */
export const CLIENT_SESSION_DAYS = 30;

/** One cookie per album, so unlocking one album never opens another. */
export const sessionCookie = (key: string) => `gallery_${key}`;

export type GalleryEvent = Pick<RequestEvent, 'getClientAddress' | 'cookies' | 'locals'>;

/** The access check for one client gallery request: key, IP, sign-in and session cookie. */
export const accessFor = (event: GalleryEvent, key: string) =>
	galleryAccess(
		{
			findGalleryByKey,
			findSession: (albumId, hash, version) => clientAccess.findSession(albumId, hash, version),
			limit: (name, ip) => checkLimit(name, { ip })
		},
		key,
		{
			ip: event.getClientAddress(),
			photographerId: event.locals.photographerId,
			sessionToken: event.cookies.get(sessionCookie(key))
		}
	);

/** Runs `handler` for an open gallery; any other outcome becomes its error response. */
export async function withGallery(
	event: GalleryEvent & Pick<RequestEvent, 'params'>,
	handler: (gallery: Gallery, key: string) => Promise<unknown>
) {
	const key = event.params.key ?? '';
	const access = await accessFor(event, key);
	switch (access.status) {
		case 'limited':
			return tooManyRequests(access);
		case 'missing':
			return apiError(404, 'not_found');
		case 'locked':
			return apiError(401, 'locked', { mode: access.mode });
		case 'open': {
			const body = await handler(access.gallery, key);
			if (body === null) return apiError(400, 'invalid_input');
			return Response.json(body, { headers: GALLERY_HEADERS });
		}
	}
}

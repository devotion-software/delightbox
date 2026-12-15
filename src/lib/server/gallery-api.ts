import type { RequestEvent } from '@sveltejs/kit';
import { apiError } from './auth/access.ts';
import { findGalleryByKey } from './data/index.ts';
import { galleryAccess, type Gallery } from './gallery-access.ts';
import { tooManyRequests } from './limits.ts';
import { checkLimit } from './rate-limit.ts';

/** Client galleries are never cached by shared caches or indexed by search engines. */
export const GALLERY_HEADERS = { 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' };

/** The access check for one client gallery request, from the key and the visitor's IP. */
export const accessFor = (event: Pick<RequestEvent, 'getClientAddress'>, key: string) =>
	galleryAccess(
		{ findGalleryByKey, limit: (name, ip) => checkLimit(name, { ip }) },
		key,
		event.getClientAddress()
	);

/** Runs `handler` for an open gallery; any other outcome becomes its error response. */
export async function withGallery(
	event: Pick<RequestEvent, 'getClientAddress' | 'params'>,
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

import { DOWNLOADS_VIA_APP } from '$app/env/private';
import type { RequestEvent } from '@sveltejs/kit';
import { apiError } from './auth/access.ts';
import { forPhotographer, NotFoundError } from './data/index.ts';
import { attachment } from './download-name.ts';
import type { Gallery } from './gallery-access.ts';
import { tooManyRequests } from './limits.ts';
import { createPhotoLinks, downloadType } from './photo-links.ts';
import { checkLimit } from './rate-limit.ts';
import { storage } from './storage/index.ts';

// Client downloads of originals (step 17). The caller has passed the gallery's access check
// (withGallery); this adds the download check: the album's download control, then the photo
// must be a finished one in this album. Paid downloads wait for Phase 4 and are refused here.

const photoLinks = createPhotoLinks(storage);

/** Whether this gallery lets clients download originals. Phase 4 adds paid entitlements. */
export const downloadsAllowed = (gallery: Pick<Gallery, 'downloadMode'>) =>
	gallery.downloadMode === 'free';

/**
 * One original, as a redirect to a 15-minute storage link named for the photo, or streamed
 * through the app when DOWNLOADS_VIA_APP is set (R2 not honouring the name).
 */
export async function downloadPhoto(
	event: Pick<RequestEvent, 'getClientAddress'>,
	gallery: Gallery,
	photoId: string
) {
	if (!downloadsAllowed(gallery)) return apiError(403, 'downloads_off');
	const limit = await checkLimit('photoDownload', { ip: event.getClientAddress() });
	if (!limit.allowed) return tooManyRequests(limit);

	let photo;
	try {
		photo = await forPhotographer(gallery.photographerId).photos.get(gallery.albumId, photoId);
	} catch (e) {
		if (e instanceof NotFoundError) return apiError(404, 'not_found');
		throw e;
	}
	// View only (18 Dec 2026).
	if (!photo.downloadable) return apiError(403, 'not_downloadable');
	return originalResponse(photo);
}

/**
 * The response for one original, after the caller's checks: a redirect to a 15-minute
 * storage link named for the photo, or streamed when DOWNLOADS_VIA_APP is set. Order
 * downloads (step 28) use it too.
 */
export async function originalResponse(photo: Parameters<typeof photoLinks.download>[0]) {
	const disposition = attachment(photo.filename);

	if (DOWNLOADS_VIA_APP) {
		const file = await storage.get(photo.originalKey);
		if (!file) return apiError(404, 'not_found');
		return new Response(file.body, {
			headers: {
				'content-type': downloadType(photo),
				'content-disposition': disposition,
				'x-content-type-options': 'nosniff',
				...(file.size === null ? {} : { 'content-length': String(file.size) })
			}
		});
	}
	// Not Response.redirect: its headers are read-only, and the gallery headers are added after.
	return new Response(null, {
		status: 302,
		headers: { location: await photoLinks.download(photo, disposition) }
	});
}

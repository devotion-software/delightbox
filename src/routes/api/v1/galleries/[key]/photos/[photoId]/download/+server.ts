import { downloadPhoto } from '#lib/server/downloads.ts';
import { withGallery } from '#lib/server/gallery-api.ts';
import type { RequestHandler } from './$types';

/**
 * Downloads one original, when the album's downloads are free: a redirect to a short-lived
 * storage link that saves it under its own file name. No sign-in; the gallery's access rules.
 */
export const GET: RequestHandler = (event) =>
	withGallery(event, (gallery) => downloadPhoto(event, gallery, event.params.photoId));

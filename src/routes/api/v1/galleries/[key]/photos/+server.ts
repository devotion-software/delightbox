import { withGallery } from '#lib/server/gallery-api.ts';
import { clientPhotos } from '#lib/server/served-photos.ts';
import type { RequestHandler } from './$types';

/** A page of a client gallery's photos with expiring links. No sign-in. */
export const GET: RequestHandler = (event) =>
	withGallery(event, (gallery) => clientPhotos(gallery, event.url.searchParams.get('cursor')));

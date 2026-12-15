import { withGallery } from '#lib/server/gallery-api.ts';
import { clientGallery } from '#lib/server/served-photos.ts';
import type { RequestHandler } from './$types';

/** A client gallery: album, studio, design, folders and cover. No sign-in. */
export const GET: RequestHandler = (event) => withGallery(event, clientGallery);

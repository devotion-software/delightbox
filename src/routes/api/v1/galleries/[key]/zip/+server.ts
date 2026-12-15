import { downloadZip } from '#lib/server/album-zips.ts';
import { withGallery } from '#lib/server/gallery-api.ts';
import type { RequestHandler } from './$types';

/**
 * A zip of originals, when the album's downloads are free: the whole album, `?folder={id}` or
 * `?favourites`. Streamed; resumable with a Range request once every checksum is known.
 */
export const GET: RequestHandler = (event) =>
	withGallery(event, (gallery, key, visitor) => downloadZip(event, gallery, key, visitor));

/** The same headers without the zip (download managers check the size first). */
export const HEAD: RequestHandler = (event) =>
	withGallery(event, (gallery, key, visitor) =>
		downloadZip(event, gallery, key, visitor, { head: true })
	);

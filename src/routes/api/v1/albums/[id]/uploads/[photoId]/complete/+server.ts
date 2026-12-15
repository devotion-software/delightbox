import { api, ok, uploadsFor } from '#lib/server/api.ts';
import { uploadInAlbum } from '#lib/server/upload-route.ts';
import type { RequestHandler } from './$types';

/**
 * Checks the stored files and makes the photo live. 409 incomplete_upload: a file has not
 * arrived (send it and try again). 422 rejected_file: a file failed a check and the upload
 * was removed.
 */
export const POST: RequestHandler = api(async (event) => {
	const photo = await uploadsFor(event).complete(await uploadInAlbum(event));
	return ok({ photo: { id: photo.id, filename: photo.filename } });
});

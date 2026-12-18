import { api, ok, uploadsFor } from '#lib/server/api.ts';
import { photoView } from '#lib/server/views.ts';
import type { RequestHandler } from './$types';

/**
 * Checks the print JPEG and makes it the photo's, replacing any it had. 409
 * incomplete_upload: it has not arrived. 422 rejected_file (wrong_size, wrong_type, not_jpeg,
 * wrong_shape): the upload was removed.
 */
export const POST: RequestHandler = api(async (event) => {
	const photo = await uploadsFor(event).completePrintJpeg(event.params.id, event.params.photoId);
	return ok({ photo: photoView(photo, { thumbUrl: null, previewUrl: null }) });
});

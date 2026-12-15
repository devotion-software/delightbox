import type { RequestEvent } from '@sveltejs/kit';
import { NotFoundError } from './data/index.ts';
import { dataFor } from './api.ts';

/** The upload must belong to the album named in the URL, not just to this photographer. */
export async function uploadInAlbum(
	event: Pick<RequestEvent, 'locals'> & { params: { id: string; photoId: string } }
) {
	const { photo } = await dataFor(event).uploads.get(event.params.photoId);
	if (photo.albumId !== event.params.id) throw new NotFoundError('Upload');
	return event.params.photoId;
}

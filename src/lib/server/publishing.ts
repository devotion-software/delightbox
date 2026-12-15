import type { RequestEvent } from '@sveltejs/kit';
import { dataFor, ok } from './api.ts';
import { galleryPath } from './gallery-access.ts';
import { albumView } from './views.ts';

/** Publishes or unpublishes an album; answers with the album and, once published, its address. */
export async function setPublished(
	event: RequestEvent & { params: { id: string } },
	published: boolean
) {
	const data = dataFor(event);
	await data.albums.setStatus(event.params.id, published ? 'published' : 'draft');
	const [album, me] = await Promise.all([
		data.albums.get(event.params.id),
		data.photographer.get()
	]);
	return ok({
		album: albumView(album),
		galleryPath: published ? galleryPath(me.slug, album.slug, album.urlKey) : null
	});
}

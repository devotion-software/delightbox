import { error } from '@sveltejs/kit';
import { accessView } from '#lib/server/access-view.ts';
import { fontView } from '#lib/server/branding.ts';
import { forPhotographer, NotFoundError } from '#lib/server/data/index.ts';
import { galleryPath } from '#lib/server/gallery-access.ts';
import { sendDialogData } from '#lib/server/gallery-mail.ts';
import { ownerPhotos } from '#lib/server/served-photos.ts';
import { albumView, folderView, presetView } from '#lib/server/views.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, params, url }) => {
	const data = forPhotographer(locals.photographerId!);
	try {
		const album = await data.albums.get(params.id);
		const [me, folders, photos, presets, access, sending, fonts, watermarks] = await Promise.all([
			data.photographer.get(),
			data.folders.list(album.id),
			ownerPhotos(data, album.id),
			data.presets.list(),
			accessView(data, album.id, url.origin),
			sendDialogData(data, album.id),
			data.fonts.list(),
			data.watermarks.list()
		]);
		return {
			album: albumView(album),
			folders: folders.map(folderView),
			// For choosing the cover: thumbnails only.
			photos: photos.photos.map((p) => ({
				id: p.id,
				folderId: p.folderId,
				filename: p.filename,
				width: p.width,
				height: p.height,
				thumbUrl: p.thumbUrl,
				previewUrl: p.previewUrl
			})),
			presets: presets.map(presetView),
			fonts: fonts.map(fontView),
			watermarks: watermarks.map((w) => ({ id: w.id, name: w.name })),
			access: access.access,
			brandColour: me.brandColour,
			sending,
			galleryPath: galleryPath(me.slug, album.slug, album.urlKey)
		};
	} catch (e) {
		if (e instanceof NotFoundError) error(404, 'Album not found');
		throw e;
	}
};

import { fontMap, logoView } from './branding.ts';
import type { PhotographerData } from './data/index.ts';
import { ownerPhotos } from './served-photos.ts';

/**
 * What the editor's preview draws: the album as its client gallery will look, with the
 * owner's own photo links (drafts have no client links). Server only.
 */
export async function previewData(data: PhotographerData, albumId: string) {
	const album = await data.albums.get(albumId);
	// Watermarked copies where they are ready (the owner still sees the clean rest).
	const watermarkVersion = album.watermarkId
		? (await data.watermarks.get(album.watermarkId)).version
		: null;
	const [me, folders, photos, fonts] = await Promise.all([
		data.photographer.get(),
		data.folders.list(albumId),
		ownerPhotos(data, albumId, { kind: 'preview', watermarkVersion }),
		data.fonts.list()
	]);
	const coverPhoto = photos.photos.find((p) => p.id === album.coverPhotoId);
	return {
		design: album.design,
		gallery: {
			title: album.title,
			shootDate: album.shootDate,
			studio: { name: me.businessName, logo: logoView(me) },
			cover: coverPhoto
				? {
						previewUrl: coverPhoto.previewUrl,
						focalX: album.coverFocalX,
						focalY: album.coverFocalY
					}
				: null,
			folders: folders.map((f) => ({ id: f.id, name: f.name })),
			// All of them: the editor can switch to any while the preview is open.
			fonts: fontMap(fonts),
			favouritesEnabled: album.favouritesEnabled
		},
		photos: photos.photos.map((p) => ({
			id: p.id,
			folderId: p.folderId,
			filename: p.filename,
			width: p.width,
			height: p.height,
			bytes: p.originalBytes,
			thumbUrl: p.thumbUrl,
			previewUrl: p.previewUrl,
			waiting: false
		}))
	};
}

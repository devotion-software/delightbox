import type { PhotographerData } from './data/index.ts';
import { storage, VIEW_LINK_SECONDS } from './storage/index.ts';
import { photoView } from './views.ts';

/**
 * The owner's photos with viewing links. The album lookup in photos.list is the access check:
 * it fails for anyone but the owner, so links are only made for the owner's photos.
 */
export async function ownerPhotos(data: PhotographerData, albumId: string) {
	const photos = await data.photos.list(albumId);
	const views = await Promise.all(
		photos.map(async (p) =>
			photoView(p, {
				thumbUrl: await storage.viewLink(p.thumbKey),
				previewUrl: await storage.viewLink(p.previewKey)
			})
		)
	);
	return { photos: views, linksExpireIn: VIEW_LINK_SECONDS };
}

/** A viewing link for each album's cover thumbnail (dashboard cards). */
export async function coverThumbs(data: PhotographerData, coverIds: string[]) {
	const keys = await data.photos.thumbKeys(coverIds);
	const entries = await Promise.all(
		keys.map(async ({ id, thumbKey }) => [id, await storage.viewLink(thumbKey)] as const)
	);
	return new Map(entries);
}

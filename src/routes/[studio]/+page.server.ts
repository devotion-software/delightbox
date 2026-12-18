import { error } from '@sveltejs/kit';
import { logoView } from '#lib/server/branding.ts';
import { fontMap } from '#lib/server/branding.ts';
import { findPortfolio, forPhotographer } from '#lib/server/data/index.ts';
import { galleryPath } from '#lib/server/gallery-access.ts';
import { iconPath } from '#lib/server/icon.ts';
import { portfolioCovers } from '#lib/server/served-photos.ts';
import type { PageServerLoad } from './$types';

// A photographer's public portfolio (owner, 18 Dec 2026): their chosen albums at /{studio}.
// Off, missing or suspended: the same "Not Found" as any address that never existed. The
// photographer can preview their own while it is off.

export const load: PageServerLoad = async ({ params, locals, setHeaders }) => {
	const found = await findPortfolio(params.studio, locals.photographerId);
	if (!found) error(404, 'Not Found');
	const { studio, albums, categories, isOwner } = found;
	// Cover links expire, so the page is never cached.
	setHeaders({
		'cache-control': 'private, no-store',
		...(studio.enabled && studio.settings.indexable ? {} : { 'x-robots-tag': 'noindex' })
	});

	const s = studio.settings;
	const [covers, fonts] = await Promise.all([
		portfolioCovers(albums),
		forPhotographer(studio.id).fonts.forRefs([s.fonts.heading, s.fonts.body])
	]);
	return {
		galleryIcon: studio.iconKey ? iconPath(studio.iconKey) : null,
		studio: { name: studio.businessName, logo: logoView(studio) },
		settings: s,
		fonts: fontMap(fonts),
		indexable: studio.enabled && s.indexable,
		/** The owner looking at their own portfolio while it is switched off. */
		preview: isOwner && !studio.enabled,
		albums: albums.map((a) => {
			const cover = covers.get(a.id);
			return {
				id: a.id,
				title: a.title,
				shootDate: a.shootDate,
				path: galleryPath(studio.slug, a.slug, a.urlKey),
				// Opening it asks for a PIN or password first.
				locked: a.accessMode !== 'share_link',
				cover: cover
					? {
							url: s.columns === 1 ? cover.previewUrl : cover.thumbUrl,
							focalX: a.coverFocalX,
							focalY: a.coverFocalY
						}
					: null
			};
		}),
		categories: categories.map((c) => ({ id: c.id, name: c.name, albumIds: c.albumIds }))
	};
};

import { fontView, logoView } from '#lib/server/branding.ts';
import { forPhotographer } from '#lib/server/data/index.ts';
import { INVITE_MODES } from '#lib/server/data/portfolio.ts';
import { coverThumbs } from '#lib/server/served-photos.ts';
import { portfolioView } from '#lib/server/views.ts';
import type { PageServerLoad } from './$types';

// Account → Portfolio (owner, 18 Dec 2026). Changes go through the API (rule 6); this load
// gathers what the screen and its live preview need.

export const load: PageServerLoad = async ({ locals, url }) => {
	const data = forPhotographer(locals.photographerId!);
	const [portfolio, me, albums, presets, fonts, categories, byAlbum] = await Promise.all([
		data.portfolio.get(),
		data.photographer.get(),
		data.albums.list(),
		data.presets.list(),
		data.fonts.list(),
		data.categories.list(),
		data.categories.byAlbum()
	]);
	const covers = await coverThumbs(
		data,
		albums.flatMap((a) => (a.coverPhotoId ? [a.coverPhotoId] : []))
	);
	const now = new Date();
	return {
		portfolio: portfolioView(portfolio, me.slug),
		origin: url.origin,
		studio: { name: me.businessName, logo: logoView(me) },
		brandColour: me.brandColour,
		albums: albums.map((a) => ({
			id: a.id,
			title: a.title,
			shootDate: a.shootDate,
			// Shown on the public page when listed (data/portfolio.ts findPortfolio).
			published: a.status === 'published',
			expired: !!a.expiresAt && a.expiresAt <= now,
			takenDown: !!a.takenDownAt,
			inviteOnly: (INVITE_MODES as readonly string[]).includes(a.accessMode),
			locked: a.accessMode === 'pin' || a.accessMode === 'password',
			cover: a.coverPhotoId
				? {
						url: covers.get(a.coverPhotoId) ?? null,
						focalX: a.coverFocalX,
						focalY: a.coverFocalY
					}
				: null,
			categoryIds: byAlbum.get(a.id) ?? []
		})),
		presets: presets.map((p) => ({ id: p.id, name: p.name, design: p.design })),
		fonts: fonts.map(fontView),
		categories: categories.map((c) => ({ id: c.id, name: c.name }))
	};
};

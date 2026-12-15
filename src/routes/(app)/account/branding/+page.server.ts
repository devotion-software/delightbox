import { forPhotographer } from '#lib/server/data/index.ts';
import { brandingView } from '#lib/server/branding.ts';
import { watermarkView } from '#lib/server/watermarks.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const data = forPhotographer(locals.photographerId!);
	const [me, wording, watermarks, counts, fonts] = await Promise.all([
		data.photographer.get(),
		data.photographer.emailWording(),
		data.watermarks.list(),
		data.watermarks.albumCounts(),
		data.fonts.list()
	]);
	return {
		branding: brandingView(me, url.origin),
		wording,
		watermarks: watermarks.map((w) => watermarkView(w, counts.get(w.id))),
		fonts: fonts.map((f) => ({ ref: `upload:${f.id}`, name: f.name }))
	};
};

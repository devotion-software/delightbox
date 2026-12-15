import { forPhotographer } from '#lib/server/data/index.ts';
import { brandingView } from '#lib/server/branding.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const data = forPhotographer(locals.photographerId!);
	const [me, wording] = await Promise.all([
		data.photographer.get(),
		data.photographer.emailWording()
	]);
	return { branding: brandingView(me, url.origin), wording };
};

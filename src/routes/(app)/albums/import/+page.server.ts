import { forPhotographer } from '#lib/server/data/index.ts';
import type { PageServerLoad } from './$types';

// Import from other platforms' downloads (owner, 18 Dec 2026). The page does the work in the
// browser, through POST /api/v1/imports and the normal upload API.

export const load: PageServerLoad = async ({ locals }) => {
	const data = forPhotographer(locals.photographerId!);
	const [presets, metadataRemove] = await Promise.all([
		data.presets.list(),
		data.photographer.metadataDefault()
	]);
	return { presets: presets.map((p) => ({ id: p.id, name: p.name })), metadataRemove };
};

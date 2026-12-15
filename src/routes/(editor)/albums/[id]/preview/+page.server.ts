import { error } from '@sveltejs/kit';
import { previewData } from '#lib/server/preview-data.ts';
import { forPhotographer, NotFoundError } from '#lib/server/data/index.ts';
import type { PageServerLoad } from './$types';

// The editor's live preview, shown in a frame. Owner only, never cached or indexed.
export const load: PageServerLoad = async ({ locals, params, setHeaders }) => {
	setHeaders({ 'cache-control': 'private, no-store', 'x-robots-tag': 'noindex' });
	try {
		return await previewData(forPhotographer(locals.photographerId!), params.id);
	} catch (e) {
		if (e instanceof NotFoundError) error(404, 'Album not found');
		throw e;
	}
};

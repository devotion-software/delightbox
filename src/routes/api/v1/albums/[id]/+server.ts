import { api, dataFor, inputs, jsonBody, noContent, ok } from '#lib/server/api.ts';
import { selling } from '#lib/server/stripe.ts';
import { albumView, folderView } from '#lib/server/views.ts';
import { watermarkProgress } from '#lib/server/watermarks.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = api(async (event) => {
	const data = dataFor(event);
	const album = await data.albums.get(event.params.id);
	const [folders, watermarking] = await Promise.all([
		data.folders.list(album.id),
		watermarkProgress(data, album)
	]);
	return ok({ album: albumView(album), folders: folders.map(folderView), watermarking });
});

export const PATCH: RequestHandler = api(async (event) => {
	const input = await jsonBody(event.request, inputs.updateAlbum);
	const data = dataFor(event);
	// Turning paid downloads on needs selling to be ready (step 27). An album already paid
	// keeps saving its other settings if selling stops later.
	// Print orders likewise, and need a priced size in the price list (step 31).
	if (input.downloadMode === 'paid' || input.printOrdersEnabled === true) {
		const current = await data.albums.get(event.params.id);
		if (input.downloadMode === 'paid' && current.downloadMode !== 'paid')
			await selling.assertCanSell(event.locals.photographerId!);
		if (input.printOrdersEnabled === true && !current.printOrdersEnabled)
			await selling.assertCanSellPrints(event.locals.photographerId!);
	}
	const updated = await data.albums.update(event.params.id, input);
	return ok({ album: albumView(updated) });
});

/** Moves the album to Recently deleted; it can be restored for 30 days. */
export const DELETE: RequestHandler = api(async (event) => {
	await dataFor(event).albums.delete(event.params.id);
	return noContent();
});

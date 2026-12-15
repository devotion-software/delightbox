import { api, dataFor } from '#lib/server/api.ts';
import { NotFoundError } from '#lib/server/data/index.ts';
import { exportFilename, favouriteLists, favouritesCsv } from '#lib/server/favourite-lists.ts';
import type { RequestHandler } from './$types';

/** One client's favourites as a CSV file (file name and folder, in the order picked). */
export const GET: RequestHandler = api(async (event) => {
	const data = dataFor(event);
	const [album, lists] = await Promise.all([
		data.albums.get(event.params.id),
		favouriteLists(data, event.params.id)
	]);
	const list = lists.find((l) => l.id === event.params.listId);
	if (!list) throw new NotFoundError('Favourites');
	return new Response(favouritesCsv(list), {
		headers: {
			'content-type': 'text/csv; charset=utf-8',
			'content-disposition': `attachment; filename="${exportFilename(album.slug, list)}"`,
			'cache-control': 'no-store',
			'x-content-type-options': 'nosniff'
		}
	});
});

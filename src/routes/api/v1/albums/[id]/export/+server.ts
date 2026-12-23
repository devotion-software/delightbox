import { exportAlbum } from '#lib/server/account-export.ts';
import { api } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

/** A zip of the album's originals for its photographer. Resumable, like client zips. */
export const GET: RequestHandler = api((event) => exportAlbum(event, event.params.id));
export const HEAD: RequestHandler = api((event) =>
	exportAlbum(event, event.params.id, { head: true })
);

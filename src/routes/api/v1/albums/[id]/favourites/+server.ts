import { api, dataFor, ok } from '#lib/server/api.ts';
import { favouriteLists } from '#lib/server/favourite-lists.ts';
import type { RequestHandler } from './$types';

/** Clients' favourites in this album: one list per client, with each photo's file name. */
export const GET: RequestHandler = api(async (event) =>
	ok({ lists: await favouriteLists(dataFor(event), event.params.id) })
);

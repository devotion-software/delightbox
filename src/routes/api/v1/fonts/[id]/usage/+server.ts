import { api, dataFor, ok } from '#lib/server/api.ts';
import type { RequestHandler } from './$types';

/** The albums and presets using a font, to warn before it is deleted. */
export const GET: RequestHandler = api(async (event) =>
	ok(await dataFor(event).fonts.usage(event.params.id))
);

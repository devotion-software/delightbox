import { api } from '#lib/server/api.ts';
import { setPublished } from '#lib/server/publishing.ts';
import type { RequestHandler } from './$types';

/** Makes the gallery reachable at its address. 409 empty_album until a photo has finished. */
export const POST: RequestHandler = api((event) => setPublished(event, true));

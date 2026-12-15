import { api } from '#lib/server/api.ts';
import { setPublished } from '#lib/server/publishing.ts';
import type { RequestHandler } from './$types';

/** Takes the gallery offline: its address answers 404 like any unknown one. */
export const POST: RequestHandler = api((event) => setPublished(event, false));

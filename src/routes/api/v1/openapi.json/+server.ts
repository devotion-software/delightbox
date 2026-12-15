import { ORIGIN } from '$app/env/private';
import { auth } from '#lib/server/auth/index.ts';
import { buildOpenApi } from '#lib/server/openapi.ts';
import type { RequestHandler } from './$types';

let cached: Promise<object> | undefined;

export const GET: RequestHandler = async () =>
	Response.json(await (cached ??= buildOpenApi(auth, ORIGIN)));

import type { RequestEvent } from '@sveltejs/kit';
import { z } from 'zod';
import { InvalidInputError, NotFoundError, forPhotographer } from './data/index.ts';
import { apiError } from './auth/access.ts';

// Shared plumbing for /api/v1 endpoints. hooks.server.ts has already refused anyone signed out.

/** The signed-in photographer's data. The ID comes from the session, never the request. */
export const dataFor = (event: Pick<RequestEvent, 'locals'>) =>
	forPhotographer(event.locals.photographerId!);

class UnsupportedMediaType extends Error {}

/**
 * The request body as JSON. Requiring the JSON content type means a browser on another site
 * cannot send it without a CORS preflight, which we never grant.
 */
export async function jsonBody<S extends z.ZodType>(request: Request, schema: S) {
	const type = request.headers.get('content-type') ?? '';
	if (!/^application\/json\b/i.test(type)) throw new UnsupportedMediaType();
	const raw: unknown = await request.json().catch(() => {
		throw new InvalidInputError('Body is not valid JSON');
	});
	const result = schema.safeParse(raw);
	if (!result.success) {
		throw new InvalidInputError(
			'Invalid input',
			result.error.issues.map((i) => ({ path: i.path, message: i.message }))
		);
	}
	return result.data;
}

/** Turns data-layer errors into JSON responses. Another photographer's ID is a plain 404. */
export function api<E extends RequestEvent>(handler: (event: E) => Promise<Response>) {
	return async (event: E) => {
		try {
			return await handler(event);
		} catch (error) {
			if (error instanceof NotFoundError) return apiError(404, 'not_found');
			if (error instanceof InvalidInputError) {
				return apiError(400, 'invalid_input', {
					issues: error.issues.map((i) => ({ path: i.path.map(String), message: i.message }))
				});
			}
			if (error instanceof UnsupportedMediaType) {
				return apiError(415, 'unsupported_media_type', { expected: 'application/json' });
			}
			throw error;
		}
	};
}

export const ok = (body: unknown, status = 200) =>
	Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export const noContent = () => new Response(null, { status: 204 });

/** Inputs the API accepts. Strict: unknown fields are an error, not silently ignored. */
export const inputs = {
	createAlbum: z.strictObject({
		title: z.string(),
		shootDate: z.string().nullable().optional(),
		startingPoint: z.enum(['editorial', 'studio', 'cinematic']).optional()
	}),
	updateAlbum: z.strictObject({
		title: z.string().optional(),
		shootDate: z.string().nullable().optional()
	}),
	folderName: z.strictObject({ name: z.string() })
};

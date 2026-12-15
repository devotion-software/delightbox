import type { RequestHandler } from './$types';
import { checkDatabase } from '#lib/server/data/index.ts';

// Coolify's health check. 503 when the database is unreachable so a bad deploy is not
// promoted. Says nothing else about the server.
export const GET: RequestHandler = async () => {
	const database = await checkDatabase();
	return Response.json(
		{ status: database ? 'ok' : 'error', database: database ? 'ok' : 'unreachable' },
		{ status: database ? 200 : 503, headers: { 'cache-control': 'no-store' } }
	);
};

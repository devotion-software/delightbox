import { EXPORTS, exportAccount, type ExportKind } from '#lib/server/account-export.ts';
import { api } from '#lib/server/api.ts';
import { apiError } from '#lib/server/auth/access.ts';
import type { RequestEvent, RequestHandler } from './$types';

// The account export: `?include=everything` (the default), `data` or `prints`.

const answer = (head: boolean) =>
	api(async (event: RequestEvent) => {
		const include = event.url.searchParams.get('include') ?? 'everything';
		if (!(EXPORTS as readonly string[]).includes(include)) return apiError(400, 'invalid_input');
		return exportAccount(event, include as ExportKind, { head });
	});

export const GET: RequestHandler = answer(false);
export const HEAD: RequestHandler = answer(true);

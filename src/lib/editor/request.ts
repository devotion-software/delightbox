// JSON calls from the editor to the API (the same API native apps use, CLAUDE.md rule 6).

export class ApiError extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		message: string,
		/** For invalid_input: what was wrong with each field. */
		readonly issues: { path: string[]; message: string }[] = [],
		/** The whole error body, for codes that carry more (e.g. in_use lists the albums). */
		readonly body: Record<string, unknown> = {}
	) {
		super(message);
		this.name = 'ApiError';
	}
}

const MESSAGES: Record<string, string> = {
	empty_album: 'Add at least one photo before publishing.',
	not_found: 'This album could not be found. It may have been deleted.',
	invalid_input: 'Some of these settings were not accepted.',
	stale_order: 'The folders changed somewhere else. The latest order is shown.'
};

export async function request<T = unknown>(
	method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
	path: string,
	body?: unknown,
	init: RequestInit = {}
): Promise<T> {
	let res: Response;
	try {
		res = await fetch(`/api/v1${path}`, {
			method,
			headers: body === undefined ? {} : { 'content-type': 'application/json' },
			body: body === undefined ? undefined : JSON.stringify(body),
			...init
		});
	} catch {
		throw new ApiError(0, 'offline', 'Could not reach Delightbox. Check your connection.');
	}
	if (res.status === 204) return undefined as T;
	const json = (await res.json().catch(() => ({}))) as {
		error?: string;
		message?: string;
		issues?: { path: string[]; message: string }[];
	};
	if (!res.ok) {
		const code = json.error ?? String(res.status);
		throw new ApiError(
			res.status,
			code,
			MESSAGES[code] ?? json.message ?? `Something went wrong (${code}).`,
			json.issues ?? [],
			json
		);
	}
	return json as T;
}

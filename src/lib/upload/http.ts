// Small HTTP helpers for uploads. XMLHttpRequest, not fetch, because fetch cannot report how
// much of a request body has been sent.

export class HttpError extends Error {
	constructor(
		readonly status: number,
		readonly body: { error?: string; message?: string; reason?: string; missing?: string[] } = {}
	) {
		super(body.message ?? `Request failed (${status})`);
		this.name = 'HttpError';
	}
	/** Worth trying again: network trouble, timeouts and server hiccups. */
	get retryable() {
		return this.status === 0 || this.status === 408 || this.status === 429 || this.status >= 500;
	}
}

export class AbortedError extends Error {
	constructor() {
		super('Stopped');
		this.name = 'AbortedError';
	}
}

/** PUTs a body to a presigned link. Resolves with the ETag (multipart parts need it). */
export function put(
	url: string,
	body: Blob,
	options: { contentType?: string; signal: AbortSignal; onProgress?: (sent: number) => void }
): Promise<string | null> {
	return new Promise((resolve, reject) => {
		if (options.signal.aborted) return reject(new AbortedError());
		const xhr = new XMLHttpRequest();
		xhr.open('PUT', url);
		if (options.contentType) xhr.setRequestHeader('content-type', options.contentType);
		xhr.upload.onprogress = (e) => options.onProgress?.(e.loaded);
		xhr.onload = () =>
			xhr.status >= 200 && xhr.status < 300
				? resolve(xhr.getResponseHeader('etag'))
				: reject(new HttpError(xhr.status));
		xhr.onerror = () => reject(new HttpError(0));
		xhr.ontimeout = () => reject(new HttpError(408));
		xhr.onabort = () => reject(new AbortedError());
		options.signal.addEventListener('abort', () => xhr.abort(), { once: true });
		xhr.send(body);
	});
}

/** JSON request to our own API (cookies sign it). */
export async function apiCall<T>(
	method: 'GET' | 'POST' | 'DELETE',
	path: string,
	body?: unknown,
	signal?: AbortSignal
): Promise<T> {
	let res: Response;
	try {
		res = await fetch(path, {
			method,
			signal,
			headers: body === undefined ? {} : { 'content-type': 'application/json' },
			body: body === undefined ? undefined : JSON.stringify(body)
		});
	} catch (error) {
		if (signal?.aborted) throw new AbortedError();
		throw error instanceof Error && error.name === 'AbortError'
			? new AbortedError()
			: new HttpError(0);
	}
	if (res.status === 204) return undefined as T;
	const json = (await res.json().catch(() => ({}))) as T & HttpError['body'];
	if (!res.ok) throw new HttpError(res.status, json);
	return json;
}

/** Waits, unless stopped first. */
export const pause = (ms: number, signal: AbortSignal) =>
	new Promise<void>((resolve, reject) => {
		if (signal.aborted) return reject(new AbortedError());
		const timer = setTimeout(resolve, ms);
		signal.addEventListener(
			'abort',
			() => {
				clearTimeout(timer);
				reject(new AbortedError());
			},
			{ once: true }
		);
	});

/** Runs `task` until it succeeds, waiting 1, 2, 4, 8, 16 s between retryable failures. */
export async function withRetries<T>(
	task: () => Promise<T>,
	signal: AbortSignal,
	attempts = 6
): Promise<T> {
	for (let attempt = 1; ; attempt++) {
		try {
			return await task();
		} catch (error) {
			const retryable = error instanceof HttpError && error.retryable;
			if (!retryable || attempt >= attempts) throw error;
			await pause(1000 * 2 ** (attempt - 1), signal);
		}
	}
}

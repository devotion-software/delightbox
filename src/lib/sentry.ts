/**
 * Sentry settings shared by the server (src/instrumentation.server.ts) and the browser
 * (src/hooks.client.ts), as in Wrappy (owner, 18 Dec 2026).
 *
 * Privacy: gallery addresses, invite links, order links and photo links are secret, and
 * galleries hold clients' private photos and email addresses. So Sentry collects none of the
 * extras it would by default (DATA_COLLECTION), and every event, breadcrumb and span is
 * scrubbed: query strings dropped, IDs and tokens, gallery addresses, invite codes and email
 * addresses replaced. The user is an ID only. There is no session replay.
 */
import type { Breadcrumb, ErrorEvent, Event, ExhaustiveDataCollection } from '@sentry/sveltekit';

/**
 * Nothing beyond the error, its stack and the route. The defaults would send cookies, headers,
 * bodies (PINs, passwords, client emails), query strings (signed photo links) and IPs.
 */
export const DATA_COLLECTION = {
	userInfo: false,
	cookies: false,
	httpHeaders: false,
	httpBodies: [],
	urlQueryParams: false,
	graphQL: { document: false, variables: false },
	genAI: { inputs: false, outputs: false },
	mcp: { inputs: false, outputs: false },
	databaseQueryData: false,
	queues: false,
	stackFrameVariables: false,
	// Our own source lines around each stack frame: code, not data.
	frameContextLines: 5
} satisfies ExhaustiveDataCollection;

/** IDs are 25 characters and link tokens 32 (server/ids.ts, secrets.ts); path words are shorter. */
const SECRET = /[A-Za-z0-9_-]{20,}/g;
/** A query string or fragment inside a URL or path, up to whitespace or a quote. */
const QUERY = /[?#][^\s"'`]*/g;
/**
 * A gallery address's last part, `{album-slug}-{8-character key}` (src/params.ts). The key is
 * the secret and the slug often names the client, so the whole part goes.
 */
const GALLERY = /\/[a-z0-9-]+-[0-9a-z]{8}(?=$|[/?#\s"'`])/g;
/** The bare 8-character key, after /galleries/ (the API) or /report/. */
const GALLERY_KEY = /\/(galleries|report)\/[0-9a-z]{8}(?=$|[/?#\s"'`])/g;
/** Account invite codes, ABCD-EFGH-JKLM (server/ids.ts). */
const INVITE_CODE = /\b[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}\b/g;
const EMAIL = /[^\s@"'`<>(),;:]+@[^\s@"'`<>(),;:]+\.[A-Za-z]{2,}/g;

/** Secrets and personal details, for text where "?" isn't a query string (messages, SQL). */
export function scrubIds(text: string): string {
	return text
		.replace(EMAIL, ':email')
		.replace(GALLERY_KEY, '/$1/:key')
		.replace(GALLERY, '/:gallery')
		.replace(SECRET, ':token')
		.replace(INVITE_CODE, ':code');
}

/** "/studio-x/smith-wedding-ab12cd34?pin=1" → "/studio-x/:gallery" */
export function scrub(text: string): string;
export function scrub(text: string | undefined): string | undefined;
export function scrub(text: string | undefined): string | undefined {
	if (!text) return text;
	return scrubIds(text.replace(QUERY, ''));
}

/** Scrubs string values one level deep (span and breadcrumb data are flat). */
function scrubValues<T extends Record<string, unknown> | undefined>(data: T): T {
	if (!data) return data;
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(data)) out[k] = typeof v === 'string' ? scrub(v) : v;
	return out as T;
}

/**
 * Span attributes the SDK may add whatever DATA_COLLECTION says: the visitor's IP, the raw query
 * string (no "?", so scrub() can't spot it) and request headers, cookies included.
 */
const DROPPED_ATTRIBUTE =
	/^(user\.(ip_address|email|name|username)|client\.address|url\.query|http\.query|http\.(request|response)\.header\.)/;
/** Prose and SQL, where "?" is a question or a placeholder rather than a query string. */
const PROSE_ATTRIBUTE = /^(db\.query\.|sveltekit\.load\.result\.message$|sentry\.status\.message$)/;

/** Span attributes are plain values, or `{ value, type }` once typed. */
function scrubAttributes(attrs: Record<string, unknown>): Record<string, unknown> {
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(attrs)) {
		if (DROPPED_ATTRIBUTE.test(k)) continue;
		const clean = PROSE_ATTRIBUTE.test(k) ? scrubIds : scrub;
		if (typeof v === 'string') out[k] = clean(v);
		else if (v && typeof v === 'object' && 'value' in v && typeof v.value === 'string')
			out[k] = { ...v, value: clean(v.value) };
		else out[k] = v;
	}
	return out;
}

/**
 * Spans are streamed to Sentry one by one, so they skip beforeSend: their name and attributes
 * (url.full, url.path, http.target…) are scrubbed here.
 */
export function scrubSpan<T extends { name: string; attributes: Record<string, unknown> }>(
	span: T
): T {
	return { ...span, name: scrub(span.name), attributes: scrubAttributes(span.attributes) };
}

export function scrubBreadcrumb(crumb: Breadcrumb): Breadcrumb {
	return { ...crumb, message: scrub(crumb.message), data: scrubValues(crumb.data) };
}

/** Strips anything that could hold a secret link or personal details from an error or transaction. */
export function scrubEvent<T extends Event>(event: T): T {
	if (event.request) {
		const ua = event.request.headers?.['user-agent'] ?? event.request.headers?.['User-Agent'];
		event.request = {
			method: event.request.method,
			url: scrub(event.request.url),
			...(ua ? { headers: { 'user-agent': ua } } : {})
		};
	}
	if (event.user) event.user = event.user.id ? { id: event.user.id } : undefined;
	event.transaction = scrub(event.transaction);
	if (event.message) event.message = scrubIds(event.message);
	if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb);
	if (event.spans) {
		for (const span of event.spans) {
			span.description = scrub(span.description);
			span.data = scrubValues(span.data);
		}
	}
	const trace = event.contexts?.trace;
	if (trace?.data) trace.data = scrubValues(trace.data);
	for (const ex of event.exception?.values ?? []) if (ex.value) ex.value = scrubIds(ex.value);
	if (event.extra) {
		for (const [k, v] of Object.entries(event.extra))
			if (typeof v === 'string') event.extra[k] = scrubIds(v);
	}
	return event;
}

/** 0–1, defaulting to 10% of requests and page loads traced. */
export function tracesSampleRate(value: string | undefined): number {
	const n = Number(value);
	return value && Number.isFinite(n) && n >= 0 && n <= 1 ? n : 0.1;
}

/** Options common to both SDKs. */
export function sharedOptions() {
	return {
		dataCollection: DATA_COLLECTION,
		beforeSend: (event: ErrorEvent) => scrubEvent(event),
		beforeSendSpan: scrubSpan,
		beforeBreadcrumb: (crumb: Breadcrumb) => scrubBreadcrumb(crumb)
	};
}

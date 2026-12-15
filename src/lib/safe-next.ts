/**
 * Where to go after signing in. Only paths on this site: "//evil.com" and "/\evil.com" are
 * other sites to a browser, and a full URL could be anywhere.
 */
export function safeNext(next: string | null | undefined, fallback = '/dashboard'): string {
	if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) {
		return fallback;
	}
	try {
		const url = new URL(next, 'http://x.invalid');
		if (url.origin !== 'http://x.invalid') return fallback;
		return url.pathname + url.search + url.hash;
	} catch {
		return fallback;
	}
}

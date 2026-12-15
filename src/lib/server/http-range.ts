// HTTP range requests (RFC 9110, section 14), for resuming album zips. Only a single range is
// served; anything else gets the whole file, which the RFC allows.

export type ByteRange = { first: number; last: number };

/**
 * The range a request asks for in a file of `size` bytes: a range, 'unsatisfiable' (416), or
 * null for the whole file. `etag` is the file's strong ETag: an If-Range that does not match it
 * means the client's partial copy is of another version, so it gets the whole file.
 */
export function requestedRange(
	headers: Pick<Headers, 'get'>,
	size: number,
	etag: string
): ByteRange | 'unsatisfiable' | null {
	const header = headers.get('range');
	if (!header) return null;
	const ifRange = headers.get('if-range');
	if (ifRange !== null && ifRange !== etag) return null;

	const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
	if (!match) return null; // other units, several ranges, or nonsense
	const [, a, b] = match;
	if (a === '' && b === '') return null;
	if (a === '') {
		// The last b bytes.
		const n = Number(b);
		if (n === 0) return 'unsatisfiable';
		return { first: Math.max(0, size - n), last: size - 1 };
	}
	const first = Number(a);
	const last = b === '' ? size - 1 : Math.min(Number(b), size - 1);
	if (!Number.isSafeInteger(first) || first > Number(b === '' ? first : b)) return null;
	if (first >= size) return 'unsatisfiable';
	return { first, last };
}

import { fileTypeFromBuffer } from 'file-type';

// The real type of an uploaded original, read from its first bytes (any file may be uploaded,
// owner, 17 Dec 2026). Recorded on the photo; it decides what the server may do with the file
// (only JPEGs are read for prints), not what may be uploaded.

/** Bytes read from the start of an original to tell its type. */
export const TYPE_SNIFF_BYTES = 1024 * 1024;

export const UNKNOWN_TYPE = 'application/octet-stream';

/** The file's type from its first bytes, or application/octet-stream if not recognised. */
export async function typeFromBytes(head: Uint8Array): Promise<string> {
	try {
		return (await fileTypeFromBuffer(head))?.mime ?? UNKNOWN_TYPE;
	} catch {
		return UNKNOWN_TYPE;
	}
}

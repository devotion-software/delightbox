// Random IDs for every table. Lowercase letters and digits only, because MariaDB's default
// collation ignores case: "aB" and "Ab" would compare equal. 25 characters of base 36 is
// about 129 bits, so IDs cannot be guessed.

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/** Uniformly random string from ALPHABET, using rejection sampling to avoid modulo bias. */
export function randomString(length: number): string {
	const out: string[] = [];
	// 252 is the largest multiple of 36 below 256.
	while (out.length < length) {
		const bytes = crypto.getRandomValues(new Uint8Array(Math.min(length * 2, 65_536)));
		for (const b of bytes) {
			if (b < 252) out.push(ALPHABET[b % 36]);
			if (out.length === length) break;
		}
	}
	return out.join('');
}

export const ID_LENGTH = 25;
export const newId = () => randomString(ID_LENGTH);

/** The unguessable part of a gallery address: /{studio}/{album-slug}-{key}. */
export const URL_KEY_LENGTH = 8;
export const newUrlKey = () => randomString(URL_KEY_LENGTH);

// Random IDs for every table. Lowercase letters and digits only, because MariaDB's default
// collation ignores case: "aB" and "Ab" would compare equal. 25 characters of base 36 is
// about 129 bits, so IDs cannot be guessed.

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

/** Uniformly random string from `alphabet`, using rejection sampling to avoid modulo bias. */
export function randomString(length: number, alphabet = ALPHABET): string {
	const out: string[] = [];
	// The largest multiple of the alphabet size that fits in a byte (252 for 36).
	const cutoff = 256 - (256 % alphabet.length);
	while (out.length < length) {
		const bytes = crypto.getRandomValues(new Uint8Array(Math.min(length * 2, 65_536)));
		for (const b of bytes) {
			if (b < cutoff) out.push(alphabet[b % alphabet.length]);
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

/** Sign-up invite codes: XXXX-XXXX-XXXX, no 0/O or 1/I/L to misread. About 60 bits. */
const INVITE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export function newInviteCode(): string {
	return randomString(12, INVITE_ALPHABET).replace(/(.{4})(?=.)/g, '$1-');
}

/** Typed codes: case, spaces and dashes do not matter. */
export const normaliseInviteCode = (code: string) => code.toUpperCase().replace(/[^0-9A-Z]/g, '');

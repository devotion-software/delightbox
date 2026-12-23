import { describe, expect, it } from 'vitest';
import { apiKeyIn, keyMayRead, newApiKey } from './api-keys.ts';
import { sha256 } from './secrets.ts';

const album = 'a'.repeat(25);
const photo = 'b'.repeat(25);

describe('API keys', () => {
	it('makes a key whose hash is all that is stored', () => {
		const { token, tokenHash, lastFour } = newApiKey();
		expect(token).toMatch(/^dbx_[0-9a-z]{32}$/);
		expect(tokenHash).toBe(sha256(token));
		expect(token.endsWith(lastFour)).toBe(true);
		expect(newApiKey().token).not.toBe(token);
	});

	it('is told apart from a sign-in token', () => {
		expect(apiKeyIn(new Headers({ authorization: 'Bearer dbx_abc' }))).toBe('dbx_abc');
		expect(apiKeyIn(new Headers({ authorization: 'Bearer abc.def' }))).toBeNull();
		expect(apiKeyIn(new Headers())).toBeNull();
	});

	it.each([
		['/api/v1/albums', null],
		[`/api/v1/albums/${album}`, album],
		[`/api/v1/albums/${album}/folders`, album],
		[`/api/v1/albums/${album}/photos`, album],
		[`/api/v1/albums/${album}/categories`, album],
		[`/api/v1/albums/${album}/photos/${photo}/original`, album],
		['/api/v1/categories', null],
		['/api/v1/me/portfolio', null]
	])('may read %s', (path, albumId) => {
		expect(keyMayRead('GET', path)).toEqual({ albumId });
		for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'])
			expect(keyMayRead(method, path)).toBeNull();
	});

	it.each([
		'/api/v1/me',
		'/api/v1/me/api-keys',
		'/api/v1/me/export',
		'/api/v1/me/orders',
		`/api/v1/albums/${album}/export`,
		`/api/v1/albums/${album}/favourites`,
		`/api/v1/albums/${album}/access`,
		`/api/v1/albums/${album}/photos/`,
		'/api/v1/albums/../me'
	])('may not read %s', (path) => {
		expect(keyMayRead('GET', path)).toBeNull();
	});
});

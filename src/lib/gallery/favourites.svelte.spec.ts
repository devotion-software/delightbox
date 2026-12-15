import { describe, expect, it, vi } from 'vitest';
import { Favourites } from './favourites.svelte.ts';

const reply = (photoIds: string[], name: string | null = 'Ann') =>
	Promise.resolve(Response.json({ favourites: { name, photoIds } }));

const asFetch = (f: ReturnType<typeof vi.fn>) => f as unknown as typeof fetch;

describe('Favourites', () => {
	it('hearts at once and saves in the background', async () => {
		const fetch = vi.fn(() => reply(['a']));
		const f = new Favourites(
			'abcd1234',
			{ name: 'Ann', photoIds: [], needsName: false },
			{ fetch: asFetch(fetch) }
		);
		expect(f.toggle('a')).toBe('saving');
		expect(f.has('a')).toBe(true);
		await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
		expect(fetch.mock.calls[0]).toEqual([
			'/api/v1/galleries/abcd1234/favourites/a',
			{ method: 'PUT' }
		]);
	});

	it('asks for a name before the first pick, then saves it', async () => {
		const fetch = vi.fn(() => reply(['a'], 'Ann'));
		const f = new Favourites(
			'abcd1234',
			{ name: null, photoIds: [], needsName: true },
			{ fetch: asFetch(fetch) }
		);
		expect(f.toggle('a')).toBe('name');
		expect(f.has('a')).toBe(false);
		expect(fetch).not.toHaveBeenCalled();
		expect(await f.start('Ann ', 'a')).toBe(true);
		expect(f.needsName).toBe(false);
		expect(f.count).toBe(1);
		const [, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
		expect(JSON.parse(init.body as string)).toEqual({ name: 'Ann ' });
	});

	it('puts the heart back and says so when a save fails', async () => {
		const fetch = vi.fn(() =>
			Promise.resolve(Response.json({ error: 'too_many_requests' }, { status: 429 }))
		);
		const f = new Favourites(
			'abcd1234',
			{ name: 'Ann', photoIds: ['a'], needsName: false },
			{ fetch: asFetch(fetch) }
		);
		f.toggle('a');
		expect(f.has('a')).toBe(false);
		await vi.waitFor(() => expect(f.has('a')).toBe(true));
		expect(f.message).toMatch(/Too many changes/);
	});

	it('saves nothing without a gallery key (the editor preview)', () => {
		const fetch = vi.fn();
		const f = new Favourites(
			null,
			{ name: null, photoIds: [], needsName: true },
			{ fetch: asFetch(fetch) }
		);
		expect(f.toggle('a')).toBe('saving');
		expect(f.has('a')).toBe(true);
		expect(fetch).not.toHaveBeenCalled();
	});
});

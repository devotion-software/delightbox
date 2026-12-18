import { expect, test, type APIRequestContext } from '@playwright/test';
import { apiToken, createAccount } from './helpers.ts';

// The albums API as a native app uses it, and tenancy over HTTP (CLAUDE.md rule 1).

function client(request: APIRequestContext, token: string) {
	const headers = { authorization: `Bearer ${token}` };
	return {
		get: (path: string) => request.get(`/api/v1${path}`, { headers }),
		post: (path: string, data?: object) => request.post(`/api/v1${path}`, { headers, data }),
		patch: (path: string, data: object) => request.patch(`/api/v1${path}`, { headers, data }),
		delete: (path: string) => request.delete(`/api/v1${path}`, { headers })
	};
}

type Album = { id: string; title: string; slug: string; status: string };

test('create, read, rename, fold, delete and restore an album', async ({ request }) => {
	const me = client(request, await apiToken((await createAccount()).email));

	const created = await me.post('/albums', {
		title: 'Amelia & Tom',
		shootDate: '2026-06-14',
		startingPoint: 'studio'
	});
	expect(created.status()).toBe(201);
	const { album } = (await created.json()) as { album: Album };
	expect(album).toMatchObject({ title: 'Amelia & Tom', slug: 'amelia-and-tom', status: 'draft' });
	// Only the documented fields: never PIN or password hashes or access tokens.
	expect(Object.keys(album).sort()).toEqual(
		[
			'accessMode',
			'albumPricePence',
			'coverFocalX',
			'coverFocalY',
			'coverPhotoId',
			'createdAt',
			'deletesAt',
			'design',
			'downloadMode',
			'expiresAt',
			'expiresOn',
			'favouritesEnabled',
			'id',
			'keepLocation',
			'metadataRemove',
			'photoCount',
			'photoPricePence',
			'printOrdersEnabled',
			'publishedAt',
			'shootDate',
			'slug',
			'status',
			'takenDown',
			'title',
			'totalBytes',
			'updatedAt',
			'watermarkId'
		].sort()
	);

	const folder = await me.post(`/albums/${album.id}/folders`, { name: 'Ceremony' });
	expect(folder.status()).toBe(201);
	const { folder: f } = (await folder.json()) as { folder: { id: string } };
	expect(
		(await me.patch(`/albums/${album.id}/folders/${f.id}`, { name: 'The ceremony' })).status()
	).toBe(200);

	const renamed = await me.patch(`/albums/${album.id}`, { title: 'Amelia and Tom' });
	expect(((await renamed.json()) as { album: Album }).album.slug).toBe('amelia-and-tom');

	const read = (await (await me.get(`/albums/${album.id}`)).json()) as {
		folders: { name: string }[];
	};
	expect(read.folders.map((x) => x.name)).toEqual(['The ceremony']);

	expect((await me.delete(`/albums/${album.id}`)).status()).toBe(204);
	expect((await me.get(`/albums/${album.id}`)).status()).toBe(404);
	const deleted = (await (await me.get('/albums/deleted')).json()) as { albums: { id: string }[] };
	expect(deleted.albums.map((a) => a.id)).toContain(album.id);
	expect((await me.post(`/albums/${album.id}/restore`)).status()).toBe(200);
	expect((await me.get(`/albums/${album.id}`)).status()).toBe(200);
});

test("another photographer gets 404 for every one of A's album URLs, and changes nothing", async ({
	request
}) => {
	const a = client(request, await apiToken((await createAccount('A Studio')).email));
	const b = client(request, await apiToken((await createAccount('B Studio')).email));

	const { album } = (await (await a.post('/albums', { title: 'Private' })).json()) as {
		album: Album;
	};
	const { folder } = (await (
		await a.post(`/albums/${album.id}/folders`, { name: 'Secret' })
	).json()) as {
		folder: { id: string };
	};
	const { album: binned } = (await (await a.post('/albums', { title: 'Binned' })).json()) as {
		album: Album;
	};
	await a.delete(`/albums/${binned.id}`);

	const attempts = [
		b.get(`/albums/${album.id}`),
		b.patch(`/albums/${album.id}`, { title: 'Taken' }),
		b.delete(`/albums/${album.id}`),
		b.post(`/albums/${binned.id}/restore`),
		b.get(`/albums/${album.id}/folders`),
		b.post(`/albums/${album.id}/folders`, { name: 'Planted' }),
		b.patch(`/albums/${album.id}/folders/${folder.id}`, { name: 'Taken' }),
		b.delete(`/albums/${album.id}/folders/${folder.id}`)
	];
	for (const res of await Promise.all(attempts)) {
		expect(res.status(), res.url()).toBe(404);
		expect(await res.json()).toEqual({ error: 'not_found' });
	}

	const bList = (await (await b.get('/albums')).json()) as { albums: Album[] };
	expect(bList.albums).toEqual([]);
	const bDeleted = (await (await b.get('/albums/deleted')).json()) as { albums: Album[] };
	expect(bDeleted.albums).toEqual([]);

	const after = (await (await a.get(`/albums/${album.id}`)).json()) as {
		album: Album;
		folders: { name: string }[];
	};
	expect(after.album.title).toBe('Private');
	expect(after.folders.map((f) => f.name)).toEqual(['Secret']);
	expect((await a.get(`/albums/${binned.id}`)).status()).toBe(404); // still deleted
});

test('a folder must belong to the album in the URL', async ({ request }) => {
	const a = client(request, await apiToken((await createAccount()).email));
	const { album: one } = (await (await a.post('/albums', { title: 'One' })).json()) as {
		album: Album;
	};
	const { album: two } = (await (await a.post('/albums', { title: 'Two' })).json()) as {
		album: Album;
	};
	const { folder } = (await (await a.post(`/albums/${one.id}/folders`, { name: 'F' })).json()) as {
		folder: { id: string };
	};
	expect((await a.delete(`/albums/${two.id}/folders/${folder.id}`)).status()).toBe(404);
	expect((await a.get(`/albums/${one.id}/folders`)).status()).toBe(200);
});

test('refuses bad input, other content types and missing sign-in', async ({ request }) => {
	const token = await apiToken((await createAccount()).email);
	const a = client(request, token);

	const unknownField = await a.post('/albums', { title: 'X', pinHash: 'nope' });
	expect(unknownField.status()).toBe(400);
	expect(await unknownField.json()).toMatchObject({ error: 'invalid_input' });

	const blank = await a.post('/albums', { title: '   ' });
	expect(blank.status()).toBe(400);

	const badDate = await a.post('/albums', { title: 'X', shootDate: '2026-02-30' });
	expect(badDate.status()).toBe(400);

	const form = await request.post('/api/v1/albums', {
		headers: { authorization: `Bearer ${token}`, 'content-type': 'text/plain' },
		data: JSON.stringify({ title: 'Sneaky' })
	});
	expect(form.status()).toBe(415);

	expect((await request.get('/api/v1/albums')).status()).toBe(401);
});

test('a cookie request from another site is refused', async ({ page }) => {
	const res = await page.request.post('/api/v1/albums', {
		headers: { cookie: 'better-auth.session_token=anything', origin: 'https://evil.example' },
		data: { title: 'Forged' }
	});
	expect(res.status()).toBe(403);
	expect(await res.json()).toEqual({ error: 'cross_site_request' });
});

test('the API document lists the album endpoints', async ({ request }) => {
	const doc = (await (await request.get('/api/v1/openapi.json')).json()) as {
		paths: Record<string, Record<string, unknown>>;
	};
	expect(Object.keys(doc.paths)).toEqual(
		expect.arrayContaining([
			'/api/v1/albums',
			'/api/v1/albums/deleted',
			'/api/v1/albums/{id}',
			'/api/v1/albums/{id}/restore',
			'/api/v1/albums/{id}/folders',
			'/api/v1/albums/{id}/folders/{folderId}',
			'/api/v1/albums/{id}/uploads',
			'/api/v1/albums/{id}/uploads/{photoId}',
			'/api/v1/albums/{id}/uploads/{photoId}/parts',
			'/api/v1/albums/{id}/uploads/{photoId}/complete',
			'/api/v1/albums/{id}/photos',
			'/api/v1/albums/{id}/photos/delete',
			'/api/v1/albums/{id}/photos/place',
			'/api/v1/albums/{id}/folders/order',
			'/api/v1/albums/{id}/cover',
			'/api/v1/albums/{id}/design',
			'/api/v1/albums/{id}/publish',
			'/api/v1/albums/{id}/unpublish',
			'/api/v1/presets',
			'/api/v1/presets/{id}',
			'/api/v1/albums/{id}/access',
			'/api/v1/albums/{id}/invites',
			'/api/v1/albums/{id}/invites/{inviteId}',
			'/api/v1/albums/{id}/invite-link',
			'/api/v1/galleries/{key}/unlock',
			'/api/v1/galleries/{key}/code',
			'/api/v1/galleries/{key}/code/verify',
			'/api/v1/me/branding',
			'/api/v1/me/logo',
			'/api/v1/me/email-wording',
			'/api/v1/albums/{id}/send',
			'/api/v1/albums/{id}/sent',
			'/api/v1/fonts',
			'/api/v1/fonts/{id}',
			'/api/v1/fonts/{id}/usage',
			'/api/v1/watermarks',
			'/api/v1/watermarks/{id}',
			'/api/v1/watermarks/sample',
			'/api/v1/me/billing',
			'/api/v1/me/billing/card',
			'/api/v1/me/billing/preview',
			'/api/v1/albums/{id}/favourites',
			'/api/v1/albums/{id}/favourites/{listId}',
			'/api/v1/albums/{id}/favourites/{listId}/export',
			'/api/v1/galleries/{key}/favourites',
			'/api/v1/galleries/{key}/favourites/{photoId}',
			'/api/v1/galleries/{key}/photos/{photoId}/download',
			'/api/v1/galleries/{key}/zip'
		])
	);
	expect(Object.keys(doc.paths['/api/v1/albums/{id}'])).toEqual(
		expect.arrayContaining(['get', 'patch', 'delete'])
	);
});

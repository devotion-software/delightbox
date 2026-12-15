import { readFileSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { apiToken, createAccount, expectAccessible, query, signInWithCode } from './helpers.ts';
import { makePhoto } from './photos.ts';
import { client, sendAll } from './upload-api.ts';

// Uploaded fonts (step 15): the API, the editor's font step, and galleries using them.

// A real, freely licensed font (OFL) to upload.
const FONT = readFileSync(
	'node_modules/@fontsource/dm-serif-display/files/dm-serif-display-latin-400-normal.woff2'
);

async function setup(page: Page, request: APIRequestContext) {
	const account = await createAccount('Juniper Studio');
	const token = await apiToken(account.email);
	const api = client(request, token);
	const res = await api.post('/albums', { title: 'Wren & Moss', shootDate: '2026-05-02' });
	const albumId = ((await res.json()) as { album: { id: string } }).album.id;
	const photo = await makePhoto(page, 'FT_1.jpg', { width: 1200, height: 800, gps: false });
	const up = await sendAll(api, albumId, photo, photo, { width: 1200, height: 800 });
	await api.post(`/albums/${albumId}/uploads/${up.photoId}/complete`);
	return { ...account, api, token, albumId };
}

type Font = { id: string; ref: string; url: string; name: string };

const upload = (request: APIRequestContext, token: string, body: Buffer, query: string) =>
	request.post(`/api/v1/fonts?${query}`, {
		headers: { authorization: `Bearer ${token}`, 'content-type': 'font/woff2' },
		data: body
	});

test('font API: checks the file and licence, serves current fonts, keeps accounts apart', async ({
	page,
	request
}) => {
	const a = await setup(page, request);
	expect((await upload(request, a.token, FONT, 'name=Display')).status()).toBe(400);
	const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'.padEnd(600));
	const refused = await upload(request, a.token, svg, 'name=Evil&licence=confirmed');
	expect(refused.status()).toBe(422);
	expect(await refused.json()).toMatchObject({ reason: 'not_a_font' });

	const res = await upload(request, a.token, FONT, 'name=Display%20Serif&licence=confirmed');
	expect(res.status()).toBe(201);
	const font = ((await res.json()) as { font: Font }).font;
	expect(font).toMatchObject({
		name: 'Display Serif',
		format: 'woff2',
		url: expect.stringMatching(/^\/brand\/[0-9a-z]{25}\/font-[0-9a-z]{16}\.woff2$/)
	});
	const served = await page.request.get(font.url);
	expect(served.status()).toBe(200);
	expect(served.headers()).toMatchObject({
		'content-type': 'font/woff2',
		'cache-control': 'public, max-age=31536000, immutable',
		'cross-origin-resource-policy': 'same-origin'
	});
	expect(Buffer.from(await served.body()).equals(FONT)).toBe(true);

	const other = client(request, await apiToken((await createAccount('Other Studio')).email));
	expect((await other.get('/fonts')).status()).toBe(200);
	expect(((await (await other.get('/fonts')).json()) as { fonts: unknown[] }).fonts).toEqual([]);
	expect((await other.delete(`/fonts/${font.id}`)).status()).toBe(404);
	expect((await other.patch(`/fonts/${font.id}`, { name: 'Mine now' })).status()).toBe(404);
	expect((await other.get(`/fonts/${font.id}/usage`)).status()).toBe(404);

	expect((await a.api.patch(`/fonts/${font.id}`, { name: 'Headline' })).status()).toBe(200);
	expect((await a.api.delete(`/fonts/${font.id}`)).status()).toBe(204);
	expect((await page.request.get(font.url)).status()).toBe(404);
});

test('upload a font in the editor, use it in a gallery, then delete it', async ({
	page,
	request
}) => {
	const a = await setup(page, request);
	await signInWithCode(page, a.email);
	await page.goto(`/albums/${a.albumId}/design?step=fonts`);
	const preview = page.frameLocator('iframe[title="Preview of the gallery"]');
	await expect(preview.getByRole('heading', { level: 1 })).toBeVisible();

	await page.getByLabel('Font file').setInputFiles({
		name: 'Juniper-Display.woff2',
		mimeType: 'font/woff2',
		buffer: FONT
	});
	await expect(page.getByLabel('Font name')).toHaveValue('Juniper Display');
	await page.getByRole('button', { name: 'Upload font' }).click();
	await expect(page.getByText('Confirm you have a licence')).toBeVisible();
	await page.getByLabel('I have a licence to use this font on the web').check();
	await page.getByRole('button', { name: 'Upload font' }).click();
	await expect(page.getByRole('status').filter({ hasText: 'Juniper Display added' })).toBeVisible();
	await expectAccessible(page);

	// Choose it for headings: the preview's title draws in it.
	const heading = page.getByRole('group', { name: 'Heading font' });
	await heading.getByRole('radio', { name: /^Juniper Display/ }).check();
	await expect(page.getByText('All changes saved')).toBeVisible();
	const [font] = ((await (await a.api.get('/fonts')).json()) as { fonts: Font[] }).fonts;
	const family = `U${font.id}`;
	await expect(preview.getByRole('heading', { level: 1 })).toHaveCSS(
		'font-family',
		new RegExp(`^"?${family}"?,`)
	);
	await expect
		.poll(() =>
			preview
				.locator('body')
				.evaluate(async (_, f) => (await document.fonts.load(`20px "${f}"`)).length, family)
		)
		.toBeGreaterThan(0);

	// Published: clients get the font too.
	const path = (
		(await (await a.api.post(`/albums/${a.albumId}/publish`)).json()) as {
			galleryPath: string;
		}
	).galleryPath;
	const visitor = await (await page.context().browser()!.newContext()).newPage();
	await visitor.goto(new URL(path, page.url()).href);
	const title = visitor.getByRole('heading', { level: 1, name: 'Wren & Moss' });
	await expect(title).toHaveCSS('font-family', new RegExp(`^"?${family}"?,`));
	await expect
		.poll(() =>
			visitor.evaluate(
				(f) => [...document.fonts].some((x) => x.family.includes(f) && x.status === 'loaded'),
				family
			)
		)
		.toBe(true);

	// Deleting it warns which albums use it, then moves them to a library font.
	await page.getByRole('button', { name: 'Delete Juniper Display' }).click();
	const dialog = page.getByRole('dialog', { name: 'Delete Juniper Display?' });
	await expect(dialog.getByText('Album: Wren & Moss')).toBeVisible();
	await dialog.getByRole('button', { name: 'Delete font' }).click();
	await expect(
		page.getByRole('status').filter({ hasText: 'Juniper Display deleted.' })
	).toBeVisible();
	await expect(heading.getByRole('radio', { name: /^Juniper Display/ })).toHaveCount(0);
	const [row] = await query<{ design: string }>('SELECT design FROM album WHERE id = ?', [
		a.albumId
	]);
	const design = (typeof row.design === 'string' ? JSON.parse(row.design) : row.design) as {
		fonts: { heading: string };
	};
	expect(design.fonts.heading).toBe('Playfair Display');
	await visitor.reload();
	await expect(title).toHaveCSS('font-family', /^"Playfair Display DB"/);
	await visitor.context().close();
});

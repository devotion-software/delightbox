import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { apiToken, createAccount, expectAccessible, query, signInWithCode } from './helpers.ts';
import { makePhoto } from './photos.ts';
import { client, sendAll, type Client } from './upload-api.ts';

// The album editor (step 12): design API, presets, publishing, and the eight steps in a browser.

async function addPhotos(
	page: Page,
	api: Client,
	albumId: string,
	count: number,
	folderId?: string
) {
	for (let i = 0; i < count; i++) {
		const [w, h] = i % 2 ? [800, 1000] : [1200, 800];
		const photo = await makePhoto(page, `ED_${folderId ? 'F' : ''}${i + 1}.jpg`, {
			width: w,
			height: h,
			gps: false,
			hue: i * 60
		});
		const up = await sendAll(api, albumId, photo, photo, { width: w, height: h, folderId });
		expect((await api.post(`/albums/${albumId}/uploads/${up.photoId}/complete`)).status()).toBe(
			200
		);
	}
}

async function setup(page: Page, request: APIRequestContext, photos = 3) {
	const account = await createAccount('Fern Hill Photography');
	const api = client(request, await apiToken(account.email));
	const res = await api.post('/albums', { title: 'Ada & Grace', shootDate: '2026-06-14' });
	const album = ((await res.json()) as { album: { id: string; design: Record<string, unknown> } })
		.album;
	const folder = (
		(await (await api.post(`/albums/${album.id}/folders`, { name: 'Ceremony' })).json()) as {
			folder: { id: string };
		}
	).folder.id;
	if (photos) await addPhotos(page, api, album.id, photos);
	return { ...account, api, albumId: album.id, design: album.design, folder };
}

test('the design API checks every value and keeps albums apart', async ({ page, request }) => {
	const a = await setup(page, request, 0);
	const put = (design: object, api = a.api) => api.put(`/albums/${a.albumId}/design`, design);
	const colors = a.design.colors as Record<string, string>;

	const changed = { ...a.design, colors: { ...colors, background: '#f3eee6' }, columns: 4 };
	const ok = await put(changed);
	expect(ok.status()).toBe(200);
	expect(((await ok.json()) as { design: { columns: number } }).design.columns).toBe(4);

	for (const bad of [
		{ ...a.design, colors: { ...colors, background: 'red;}body{display:none' } },
		{ ...a.design, fonts: { heading: 'Comic Sans', body: 'Inter' } },
		{ ...a.design, blocks: (a.design.blocks as object[]).slice(1) },
		{ ...a.design, gap: 99 },
		{ ...a.design, extra: '<script>' }
	]) {
		const res = await put(bad);
		expect(res.status(), JSON.stringify(bad).slice(0, 80)).toBe(400);
	}

	const other = client(request, await apiToken((await createAccount('Elsewhere')).email));
	expect((await put(changed, other)).status()).toBe(404);
	expect((await other.post(`/albums/${a.albumId}/publish`)).status()).toBe(404);

	// Client actions are saved now.
	const patch = await a.api.patch(`/albums/${a.albumId}`, {
		favouritesEnabled: false,
		downloadMode: 'off'
	});
	expect(await patch.json()).toMatchObject({
		album: { favouritesEnabled: false, downloadMode: 'off', printOrdersEnabled: false }
	});
	// Print orders need a priced size in the price list first (step 31).
	const prints = await a.api.patch(`/albums/${a.albumId}`, { printOrdersEnabled: true });
	expect(prints.status()).toBe(409);
	expect(await prints.json()).toMatchObject({ error: 'no_print_sizes' });
	// Paid needs selling set up first (step 27).
	const paid = await a.api.patch(`/albums/${a.albumId}`, { downloadMode: 'paid' });
	expect(paid.status()).toBe(409);
	expect(await paid.json()).toMatchObject({ error: 'cannot_sell' });
});

test('publishing needs a photo; unpublishing closes the gallery', async ({ page, request }) => {
	const a = await setup(page, request, 0);
	const empty = await a.api.post(`/albums/${a.albumId}/publish`);
	expect(empty.status()).toBe(409);
	expect(await empty.json()).toMatchObject({ error: 'empty_album' });

	await addPhotos(page, a.api, a.albumId, 1);
	const res = await a.api.post(`/albums/${a.albumId}/publish`);
	expect(res.status()).toBe(200);
	const { galleryPath, album } = (await res.json()) as {
		galleryPath: string;
		album: { status: string; publishedAt: string };
	};
	expect(album.status).toBe('published');
	expect((await page.goto(galleryPath))?.status()).toBe(200);

	expect((await a.api.post(`/albums/${a.albumId}/unpublish`)).status()).toBe(200);
	expect((await page.goto(galleryPath))?.status()).toBe(404);
});

test('presets: save, rename, start an album from one, delete; private to each account', async ({
	page,
	request
}) => {
	const a = await setup(page, request, 0);
	const design = {
		...a.design,
		colors: { background: '#eef1ec', text: '#1f2a22', accent: '#1f2a22' }
	};
	const created = await a.api.post('/presets', { name: 'Sage weddings', design });
	expect(created.status()).toBe(201);
	const preset = ((await created.json()) as { preset: { id: string } }).preset;
	expect((await a.api.post('/presets', { name: 'Bad', design: { version: 1 } })).status()).toBe(
		400
	);

	expect((await a.api.patch(`/presets/${preset.id}`, { name: 'Sage' })).status()).toBe(204);
	const list = (await (await a.api.get('/presets')).json()) as { presets: { name: string }[] };
	expect(list.presets.map((p) => p.name)).toEqual(['Sage']);

	const fromPreset = await a.api.post('/albums', { title: 'From preset', presetId: preset.id });
	expect(await fromPreset.json()).toMatchObject({ album: { design: { colors: design.colors } } });

	const other = client(request, await apiToken((await createAccount('Elsewhere')).email));
	expect((await other.patch(`/presets/${preset.id}`, { name: 'Mine' })).status()).toBe(404);
	expect((await other.delete(`/presets/${preset.id}`)).status()).toBe(404);
	expect((await other.post('/albums', { title: 'X', presetId: preset.id })).status()).toBe(404);
	expect(((await (await other.get('/presets')).json()) as { presets: unknown[] }).presets).toEqual(
		[]
	);

	expect((await a.api.delete(`/presets/${preset.id}`)).status()).toBe(204);
});

const frame = (page: Page) => page.frameLocator('iframe[title="Preview of the gallery"]');

async function open(page: Page, albumId: string, step: string) {
	await page.goto(`/albums/${albumId}/design?step=${step}`);
	await expect(frame(page).getByRole('heading', { level: 1 })).toBeVisible();
}
const saved = (page: Page) => expect(page.getByText('All changes saved')).toBeVisible();
async function storedDesign(albumId: string) {
	const [row] = await query<{ design: string }>('SELECT design FROM album WHERE id = ?', [albumId]);
	return (typeof row.design === 'string' ? JSON.parse(row.design) : row.design) as {
		colors: Record<string, string>;
		fonts: Record<string, string>;
		menu: string;
		blocks: { type: string; visible: boolean }[];
		welcomeMessage: string;
	};
}

test('walk through the editor: changes show in the preview and are saved', async ({
	page,
	request
}) => {
	const a = await setup(page, request);
	await signInWithCode(page, a.email);
	await page.goto(`/albums/${a.albumId}`);
	await page.getByRole('link', { name: 'Design and publish' }).first().click();
	await expect(
		page.getByRole('heading', { name: 'How should your photos be organised?' })
	).toBeVisible();
	await expect(frame(page).getByRole('heading', { name: 'Ada & Grace' })).toBeVisible();

	// 1. Folders
	await page.getByLabel('New folder').fill('Party');
	await page.getByRole('button', { name: 'Add folder' }).click();
	await expect(page.getByRole('list', { name: 'Folders' }).getByRole('listitem')).toHaveCount(2);
	await page.getByRole('button', { name: 'Rename Party' }).click();
	await page.getByLabel('New name for Party').fill('Evening');
	await page.getByRole('button', { name: 'Save', exact: true }).click();
	await expect(page.getByRole('listitem', { name: 'Evening' })).toBeVisible();
	await expectAccessible(page);

	// 2. Starting point
	await page.getByRole('link', { name: 'Next' }).click();
	await page.getByRole('button', { name: 'Use Cinematic' }).click();
	await expect(frame(page).locator('.gallery')).toHaveCSS('background-color', 'rgb(18, 18, 18)');

	// 3. Colours: a quick set, then a typed colour; low contrast warns.
	await page.getByRole('link', { name: 'Next' }).click();
	await page.getByRole('button', { name: 'Sand' }).click();
	await expect(frame(page).locator('.gallery')).toHaveCSS('background-color', 'rgb(243, 238, 230)');
	await page.getByLabel('Text', { exact: true }).fill('#dddddd');
	await expect(page.getByText('Some clients may struggle to read text')).toBeVisible();
	await page.getByLabel('Text', { exact: true }).fill('#2a241d');
	await expect(page.getByText('Some clients may struggle to read text')).toBeHidden();
	await expectAccessible(page);

	// 4. Fonts: jump there with the progress bar.
	await page.getByRole('link', { name: 'Step 4: Choose your fonts' }).click();
	await page
		.getByRole('group', { name: 'Heading font' })
		.getByRole('radio', { name: /Playfair Display/ })
		.check();
	await expect(frame(page).locator('h1')).toHaveCSS('font-family', /^"Playfair Display DB"/);

	// 5. Layout
	await page.getByRole('link', { name: 'Next' }).click();
	await page.getByRole('radio', { name: 'Side' }).check();
	await expect(frame(page).locator('aside')).toBeVisible();
	await expectAccessible(page);

	// 6. Page: welcome message, and move the title to the top with the keyboard.
	await page.getByRole('link', { name: 'Next' }).click();
	await page.getByRole('textbox', { name: 'Welcome message' }).fill('Thank you for having us.');
	await expect(frame(page).getByText('Thank you for having us.')).toBeVisible();
	await page.getByRole('checkbox', { name: 'Show Folder menu' }).uncheck();
	await expect(frame(page).getByRole('navigation', { name: 'Sections' })).toHaveCount(0);
	await saved(page);

	await page.reload();
	await expect(page.getByRole('textbox', { name: 'Welcome message' })).toHaveValue(
		'Thank you for having us.'
	);
	const d = await storedDesign(a.albumId);
	expect(d.colors).toEqual({ background: '#f3eee6', text: '#2a241d', accent: '#2a241d' });
	expect(d.fonts.heading).toBe('Playfair Display');
	expect(d.menu).toBe('side');
	expect(d.blocks.find((b) => b.type === 'menu')?.visible).toBe(false);
	expect(d.welcomeMessage).toBe('Thank you for having us.');
	await expectAccessible(page);

	// 7. Access, 8. Client actions and publish.
	await page.getByRole('link', { name: 'Next' }).click();
	await expect(page.getByText('Anyone with the link')).toBeVisible();
	await page.getByRole('link', { name: 'Next' }).click();
	await page.getByRole('radio', { name: 'Off' }).first().check();
	await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
	await expectAccessible(page);
	await page.getByRole('button', { name: 'Publish album' }).click();
	await expect(page.getByText('Your gallery is published')).toBeVisible();
	const [row] = await query<{ status: string; favourites_enabled: number }>(
		'SELECT status, favourites_enabled FROM album WHERE id = ?',
		[a.albumId]
	);
	expect(row).toMatchObject({ status: 'published', favourites_enabled: 0 });
	const href = await page.getByRole('link', { name: 'Open gallery' }).getAttribute('href');
	await page.goto(href!);
	await expect(page.getByRole('heading', { level: 1, name: 'Ada & Grace' })).toBeVisible();
	await expect(page.getByText('Thank you for having us.')).toBeVisible();
});

test('the block order changes with the keyboard', async ({ page, request }) => {
	const a = await setup(page, request);
	await signInWithCode(page, a.email);
	await open(page, a.albumId, 'page');
	const before = (await storedDesign(a.albumId)).blocks.map((b) => b.type);
	await page.getByLabel('Drag to reorder Photos').focus();
	await page.keyboard.press('Space');
	await page.keyboard.press('ArrowUp');
	await page.keyboard.press('Space');
	await saved(page);
	await expect
		.poll(async () => (await storedDesign(a.albumId)).blocks.map((b) => b.type))
		.toEqual([...before.slice(0, -2), 'photos', before.at(-2)]);
});

test('save a preset and start a new album from it', async ({ page, request }) => {
	const a = await setup(page, request);
	await signInWithCode(page, a.email);
	await open(page, a.albumId, 'colours');
	await page.getByRole('button', { name: 'Sage' }).click();
	await page.getByRole('button', { name: 'Save as preset' }).click();
	await page.getByLabel('Name').fill('Garden');
	await page.getByRole('button', { name: 'Save preset' }).click();
	await expect(page.getByText('Saved as “Garden”.')).toBeVisible();

	await page.getByRole('link', { name: 'Step 2: Where would you like to start?' }).click();
	await expect(page.getByRole('list', { name: 'Your presets' })).toContainText('Garden');
	await expect(page.getByRole('button', { name: 'Garden in use' })).toBeDisabled();

	await page.goto('/dashboard');
	await page.getByRole('button', { name: 'Upload new album' }).click();
	await page.getByRole('textbox', { name: 'Title' }).fill('Second wedding');
	await page.getByRole('radio', { name: /Garden/ }).check();
	await page.getByRole('button', { name: 'Create album' }).click();
	await page.waitForURL(/\/albums\/[0-9a-z]{25}$/);
	const id = page.url().split('/').at(-1)!;
	expect((await storedDesign(id)).colors.background).toBe('#eef1ec');
});

test('unpublish from the album page', async ({ page, request }) => {
	const a = await setup(page, request);
	expect((await a.api.post(`/albums/${a.albumId}/publish`)).status()).toBe(200);
	await signInWithCode(page, a.email);
	await page.goto(`/albums/${a.albumId}`);
	await page.getByRole('button', { name: 'Unpublish' }).click();
	await page.getByRole('dialog').getByRole('button', { name: 'Unpublish' }).click();
	await expect(page.getByText('Unpublished.')).toBeVisible();
	const [row] = await query<{ status: string }>('SELECT status FROM album WHERE id = ?', [
		a.albumId
	]);
	expect(row.status).toBe('draft');
});

test.describe('on a phone', () => {
	test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

	test('questions fill the screen; the preview opens on request', async ({ page, request }) => {
		const a = await setup(page, request);
		await signInWithCode(page, a.email);
		await page.goto(`/albums/${a.albumId}/design?step=layout`);
		await expect(page.getByRole('heading', { name: 'Shape the layout' })).toBeVisible();
		expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
			390
		);
		await expect(page.getByTitle('Preview of the gallery')).toBeHidden();
		await page.getByRole('button', { name: 'Show preview' }).click();
		await expect(frame(page).getByRole('heading', { level: 1 })).toBeVisible();
		await page.getByRole('button', { name: 'Close preview' }).click();
		await expectAccessible(page);
	});
});

import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { apiToken, createAccount, expectAccessible, query } from './helpers.ts';
import { makePhoto } from './photos.ts';
import { client, sendAll, type Client } from './upload-api.ts';

// The client gallery drawn from the album's design (step 11).

const SHAPES: [number, number][] = [
	[1200, 800],
	[800, 1000],
	[900, 1200],
	[1000, 1000],
	[1200, 800],
	[800, 1200],
	[1600, 900],
	[800, 1000],
	[1000, 750]
];

/** Photos of the given shapes, each its own preview and thumbnail, so they show at that shape. */
async function uploadShaped(
	page: Page,
	api: Client,
	albumId: string,
	prefix: string,
	folderId?: string
) {
	for (const [i, [width, height]] of SHAPES.entries()) {
		const photo = await makePhoto(page, `${prefix}_${i + 1}.jpg`, {
			width,
			height,
			gps: false,
			hue: (i * 53) % 360
		});
		const upload = await sendAll(api, albumId, photo, photo, { width, height, folderId });
		expect((await api.post(`/albums/${albumId}/uploads/${upload.photoId}/complete`)).status()).toBe(
			200
		);
	}
}

async function gallery(
	page: Page,
	request: APIRequestContext,
	startingPoint: 'editorial' | 'studio' | 'cinematic',
	change: (design: Record<string, unknown>) => void = () => {}
) {
	const account = await createAccount('North Light Studio');
	const api = client(request, await apiToken(account.email));
	const res = await api.post('/albums', {
		title: 'Amelia & Tom',
		shootDate: '2026-06-14',
		startingPoint
	});
	const albumId = ((await res.json()) as { album: { id: string } }).album.id;
	const folder = async (name: string) =>
		(
			(await (await api.post(`/albums/${albumId}/folders`, { name })).json()) as {
				folder: { id: string };
			}
		).folder.id;
	const ceremony = await folder('Ceremony');
	await folder('Party');
	await uploadShaped(page, api, albumId, 'IMG');
	await uploadShaped(page, api, albumId, 'CER', ceremony);
	const [row] = await query<{ design: string; url_key: string; slug: string }>(
		'SELECT design, url_key, slug FROM album WHERE id = ?',
		[albumId]
	);
	const design = (typeof row.design === 'string' ? JSON.parse(row.design) : row.design) as Record<
		string,
		unknown
	>;
	change(design);
	await query(
		`UPDATE album SET status = 'published', published_at = NOW(3), design = ? WHERE id = ?`,
		[JSON.stringify(design), albumId]
	);
	const [studio] = await query<{ slug: string }>(
		'SELECT p.slug AS slug FROM album a JOIN photographer p ON p.id = a.photographer_id WHERE a.id = ?',
		[albumId]
	);
	return { albumId, path: `/${studio.slug}/${row.slug}-${row.url_key}` };
}

const styleOf = (page: Page, selector: string, prop: string) =>
	page
		.locator(selector)
		.first()
		.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);

test('the three starting points look different', async ({ page, request }) => {
	const seen: Record<string, string>[] = [];
	for (const point of ['editorial', 'studio', 'cinematic'] as const) {
		const g = await gallery(page, request, point);
		await page.goto(g.path);
		await expect(page.getByRole('heading', { level: 1, name: 'Amelia & Tom' })).toBeVisible();
		seen.push({
			heading: await styleOf(page, 'h1', 'font-family'),
			background: await styleOf(page, '.gallery', 'background-color'),
			side: String(await page.locator('aside').count()),
			columns: String(await page.locator('#photos-loose .column').count()),
			rows: String(await page.locator('#photos-loose .row').count())
		});
	}
	const [editorial, studio, cinematic] = seen;
	expect(editorial.heading).toMatch(/^"Cormorant Garamond DB"/);
	expect(studio.heading).toMatch(/^"Space Grotesk DB"/);
	expect(cinematic.heading).toMatch(/^"Manrope DB"/);
	expect(cinematic.background).toBe('rgb(18, 18, 18)');
	expect(editorial.background).toBe('rgb(255, 255, 255)');
	expect([editorial.side, studio.side, cinematic.side]).toEqual(['0', '1', '0']);
	expect(editorial.columns).toBe('3'); // masonry columns
	expect(Number(cinematic.rows)).toBeGreaterThan(1); // justified rows
});

test('masonry columns keep each photo whole and in order across columns', async ({
	page,
	request
}) => {
	const g = await gallery(page, request, 'editorial');
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.goto(g.path);
	const shapes = await page.locator('#photos-loose img').evaluateAll((imgs) =>
		imgs.map((i) => {
			const r = i.getBoundingClientRect();
			const img = i as HTMLImageElement;
			return {
				ratio: r.width / r.height,
				natural: img.width / img.height,
				alt: img.closest('button')!.ariaLabel
			};
		})
	);
	for (const s of shapes) expect(s.ratio).toBeCloseTo(s.natural, 1);
	// The first three photos start the three columns.
	const firstRow = await page
		.locator('#photos-loose .column')
		.evaluateAll((cols) => cols.map((c) => c.querySelector('button')!.ariaLabel));
	expect(firstRow).toEqual(['Open IMG_1.jpg', 'Open IMG_2.jpg', 'Open IMG_3.jpg']);
});

test('justified rows fill the width', async ({ page, request }) => {
	const g = await gallery(page, request, 'cinematic');
	await page.setViewportSize({ width: 1280, height: 900 });
	await page.goto(g.path);
	const rows = await page.locator('#photos-loose .row').evaluateAll((rows) =>
		rows.map((r) => {
			const cells = [...r.querySelectorAll('img')].map((i) => i.getBoundingClientRect());
			return { width: r.getBoundingClientRect().width, right: cells.at(-1)!.right - cells[0].left };
		})
	);
	for (const r of rows.slice(0, -1)) expect(Math.abs(r.width - r.right)).toBeLessThan(2);
});

test('blocks follow the saved order, hidden ones are left out, and the menu jumps', async ({
	page,
	request
}) => {
	const g = await gallery(page, request, 'editorial', (d) => {
		d.blocks = [
			{ type: 'title', visible: true },
			{ type: 'welcome', visible: true },
			{ type: 'menu', visible: true },
			{ type: 'photos', visible: true },
			{ type: 'cover', visible: false },
			{ type: 'buttons', visible: true }
		];
		d.welcomeMessage = 'Thank you for having us.\n\n<b>Enjoy</b> the photos!';
		d.showCounts = true;
	});
	await page.goto(g.path);
	await expect(page.locator('.cover')).toHaveCount(0);
	const order = await page
		.locator('main > *')
		.evaluateAll((els: Element[]) => els.map((e) => e.classList[0] ?? ''));
	// The buttons block shows once it has something in it (favourites, step 16).
	expect(order).toEqual(['title', 'welcome', 'menu', 'photos', 'buttons']);
	// The welcome message is text, never markup.
	await expect(page.getByText('<b>Enjoy</b> the photos!')).toBeVisible();
	await expect(page.locator('.welcome b')).toHaveCount(0);

	const nav = page.getByRole('navigation', { name: 'Sections' });
	await expect(nav.getByRole('link')).toHaveText([/^Photos\s*9$/, /^Ceremony\s*9$/]);
	await nav.getByRole('link', { name: /Ceremony/ }).click();
	await expect(page).toHaveURL(/#photos-/);
	await expect(page.getByRole('heading', { name: 'Ceremony' })).toBeInViewport();
	await expect(nav.getByRole('link', { name: /Ceremony/ })).toHaveAttribute('aria-current', 'true');
	await expectAccessible(page);
});

test('a side menu keeps the title in the side column, even when set to go on the cover', async ({
	page,
	request
}) => {
	const g = await gallery(page, request, 'cinematic', (d) => {
		d.menu = 'side';
	});
	await page.goto(g.path);
	await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
	await expect(page.locator('aside h1')).toBeVisible();
});

test('loads only the fonts it uses, from this site', async ({ page, request }) => {
	const g = await gallery(page, request, 'studio');
	const fonts: string[] = [];
	page.on('request', (r) => {
		if (r.resourceType() === 'font') fonts.push(new URL(r.url()).pathname);
	});
	await page.goto(g.path);
	await page.waitForLoadState('networkidle');
	expect(fonts.length).toBeGreaterThan(0);
	expect(fonts.every((f) => /space-grotesk|inter/.test(f))).toBe(true);
	const outside = await page.evaluate(() =>
		performance
			.getEntriesByType('resource')
			.map((e) => e.name)
			.filter((n) => !n.startsWith(location.origin) && !n.includes(':8333'))
	);
	expect(outside.filter((n) => !/localhost|127\.0\.0\.1/.test(n))).toEqual([]);
});

test.describe('on a phone', () => {
	test.use({ isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 } });

	for (const point of ['editorial', 'studio', 'cinematic'] as const) {
		test(`${point} fits the screen`, async ({ page, request }) => {
			const g = await gallery(page, request, point);
			await page.goto(g.path);
			await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
			expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
				390
			);
			// At most two columns.
			expect(await page.locator('#photos-loose .column').count()).toBeLessThanOrEqual(2);
			await expectAccessible(page);
		});
	}
});

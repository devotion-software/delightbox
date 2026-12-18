import { expect, test, type Page } from '@playwright/test';
import { E2E } from './env.ts';
import {
	apiToken,
	checkOnPhone,
	createAccount,
	expectAccessible,
	expectNoSideways,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { makePhoto } from './photos.ts';
import { client, sendAll, type Client } from './upload-api.ts';

// Public portfolio (owner, 18 Dec 2026): the API (step 1) and the public page (step 2).

test.beforeEach(() => resetRateLimits());

type Portfolio = {
	enabled: boolean;
	address: string;
	settings: Record<string, unknown> & { colors: { background: string }; intro: string };
	albumIds: string[];
};

test('the portfolio API: settings, listed albums and the invite-only rule', async ({ request }) => {
	const account = await createAccount('Portfolio Api');
	const api = client(request, await apiToken(account.email));
	const albumId = async (title: string) =>
		((await (await api.post('/albums', { title })).json()) as { album: { id: string } }).album.id;
	const first = await albumId('Coast');
	const second = await albumId('Harbour');

	const start = (await (await api.get('/me/portfolio')).json()) as { portfolio: Portfolio };
	expect(start.portfolio).toMatchObject({ enabled: false, albumIds: [] });
	expect(start.portfolio.address).toMatch(/^\/[a-z0-9-]{3,50}$/);

	const settings = { ...start.portfolio.settings, intro: 'Sea and sky.' };
	const saved = await api.patch('/me/portfolio', { enabled: true, settings });
	expect(saved.status()).toBe(200);
	expect(((await saved.json()) as { portfolio: Portfolio }).portfolio).toMatchObject({
		enabled: true,
		settings: { intro: 'Sea and sky.' }
	});
	const restyled = await api.patch('/me/portfolio', { startFrom: { startingPoint: 'cinematic' } });
	const look = ((await restyled.json()) as { portfolio: Portfolio }).portfolio.settings;
	expect(look.colors.background).toBe('#121212');
	expect(look.intro).toBe('Sea and sky.');

	const bad = await api.patch('/me/portfolio', {
		settings: {
			...settings,
			contact: { ...(start.portfolio.settings['contact'] as object), website: 'javascript:x' }
		}
	});
	expect(bad.status()).toBe(400);

	const listed = await api.put('/me/portfolio/albums', { albumIds: [second, first] });
	expect(((await listed.json()) as { portfolio: Portfolio }).portfolio.albumIds).toEqual([
		second,
		first
	]);

	// Invite-only: taken off, and refused.
	await api.put(`/albums/${first}/access`, { mode: 'invite_link' });
	expect(await (await api.get(`/albums/${first}/portfolio`)).json()).toEqual({ listed: false });
	const refused = await api.put(`/albums/${first}/portfolio`, { listed: true });
	expect(refused.status()).toBe(409);
	expect(await refused.json()).toMatchObject({ error: 'not_listable' });
	expect((await api.put(`/albums/${second}/portfolio`, { listed: false })).status()).toBe(200);
	expect(
		((await (await api.get('/me/portfolio')).json()) as { portfolio: Portfolio }).portfolio.albumIds
	).toEqual([]);
});

/** A published album with one photo. */
async function published(page: Page, api: Client, title: string) {
	const res = await api.post('/albums', { title });
	const albumId = ((await res.json()) as { album: { id: string } }).album.id;
	const photo = await makePhoto(page, `${title}.jpg`, { width: 1200, height: 800, gps: false });
	const up = await sendAll(api, albumId, photo, photo, { width: 1200, height: 800 });
	await api.post(`/albums/${albumId}/uploads/${up.photoId}/complete`);
	await api.post(`/albums/${albumId}/publish`);
	return albumId;
}

test('the public portfolio: listed albums only, private ones ask first, off is not found', async ({
	page,
	request,
	browser
}) => {
	const account = await createAccount('Tidewater Studio');
	const api = client(request, await apiToken(account.email));
	const coast = await published(page, api, 'Coast wedding');
	const locked = await published(page, api, 'Garden party');
	await published(page, api, 'Family day'); // never listed
	const invite = await published(page, api, 'Private session');
	await api.put(`/albums/${locked}/access`, { mode: 'pin', pin: '424242' });
	await api.put('/me/portfolio/albums', { albumIds: [coast, locked, invite] });
	await api.put(`/albums/${invite}/access`, { mode: 'invite_link' });
	const { portfolio } = (await (await api.get('/me/portfolio')).json()) as { portfolio: Portfolio };
	const settings = {
		...portfolio.settings,
		intro: 'Weddings by the sea.\n\nBased in Cornwall.',
		contact: { ...(portfolio.settings['contact'] as object), instagram: 'tidewater.studio' }
	};
	await api.patch('/me/portfolio', { settings });

	// Off: visitors get the same page as an address that never existed.
	const context = await browser.newContext({ baseURL: E2E.origin });
	const visitor = await context.newPage();
	const missing = await visitor.goto('/no-such-studio-here');
	expect(missing?.status()).toBe(404);
	const notFound = await visitor.locator('body').innerText();
	const off = await visitor.goto(portfolio.address);
	expect(off?.status()).toBe(404);
	expect(await visitor.locator('body').innerText()).toBe(notFound);

	// The owner can preview it while it is off.
	await signInWithCode(page, account.email);
	await page.goto(portfolio.address);
	await expect(page.getByRole('status')).toHaveText(/Only you can see this/);

	await api.patch('/me/portfolio', { enabled: true });
	const shown = await visitor.goto(portfolio.address);
	expect(shown?.status()).toBe(200);
	expect(shown?.headers()['cache-control']).toContain('no-store');
	expect(shown?.headers()['x-robots-tag']).toBe('noindex');
	await expect(visitor.getByRole('heading', { level: 1, name: 'Tidewater Studio' })).toBeVisible();
	await expect(visitor.getByText('Based in Cornwall.')).toBeVisible();
	await expect(visitor.getByRole('link', { name: '@tidewater.studio' })).toHaveAttribute(
		'href',
		'https://www.instagram.com/tidewater.studio/'
	);
	const albums = visitor.getByRole('list', { name: 'Albums' }).getByRole('listitem');
	await expect(albums).toHaveCount(2);
	await expect(albums.nth(0)).toContainText('Coast wedding');
	await expect(albums.nth(1)).toContainText('Garden party');
	await expect(albums.nth(1)).toContainText('Private');
	await expect(visitor.getByText('Family day')).toHaveCount(0);
	await expect(visitor.getByText('Private session')).toHaveCount(0);
	await expect(visitor.getByRole('status')).toHaveCount(0);
	// Covers are expiring links, never the stored file's address.
	const cover = await albums.nth(0).locator('img').getAttribute('src');
	expect(cover).toMatch(/[?&]X-Amz-Expires=|[?&]Expires=/);
	await expectAccessible(visitor);

	// A PIN album asks for it.
	await albums.nth(1).getByRole('link').click();
	await expect(visitor.getByRole('heading', { name: 'Enter the PIN' })).toBeVisible();
	await visitor.goBack();
	await albums.nth(0).getByRole('link').click();
	await expect(visitor.getByRole('heading', { level: 1, name: 'Coast wedding' })).toBeVisible();

	// Search engines, when switched on.
	await api.patch('/me/portfolio', { settings: { ...settings, indexable: true } });
	const indexed = await visitor.goto(portfolio.address);
	expect(indexed?.headers()['x-robots-tag']).toBeUndefined();
	await expect(visitor.locator('meta[name=robots]')).toHaveCount(0);

	await visitor.setViewportSize({ width: 375, height: 800 });
	await expectNoSideways(visitor);
	await context.close();
});

test('Account → Portfolio: switch on, choose and order albums, style it, and the album switch', async ({
	page,
	request
}) => {
	const account = await createAccount('Saltmarsh Studio');
	const api = client(request, await apiToken(account.email));
	const coast = await published(page, api, 'Coast wedding');
	const harbour = await published(page, api, 'Harbour portraits');
	const invite = await published(page, api, 'Invite only');
	await api.put(`/albums/${invite}/access`, { mode: 'invite_link' });

	await signInWithCode(page, account.email);
	await page.getByRole('button', { name: 'Account' }).click();
	await page.locator('#account-menu').getByRole('link', { name: 'Portfolio' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Portfolio' })).toBeVisible();
	await expect(page.getByRole('heading', { name: 'Your portfolio is off' })).toBeVisible();
	await page.getByRole('button', { name: 'Turn portfolio on' }).click();
	await expect(page.getByRole('heading', { name: 'Your portfolio is on' })).toBeVisible();

	// Albums: add two, reorder; invite-only cannot be added.
	const others = page.getByRole('list', { name: 'Not on your portfolio' });
	await expect(others.getByRole('listitem').filter({ hasText: 'Invite only' })).toContainText(
		'Invite-only'
	);
	await expect(others.getByRole('button', { name: 'Add Invite only' })).toHaveCount(0);
	await others.getByRole('button', { name: 'Add Coast wedding' }).click();
	await expect(page.getByText('Saved.', { exact: true })).toBeVisible();
	await others.getByRole('button', { name: 'Add Harbour portraits' }).click();
	const on = page.getByRole('list', { name: 'On your portfolio', exact: true });
	await expect(on.getByRole('listitem')).toHaveCount(2);
	await on.getByRole('button', { name: 'Move Harbour portraits up' }).click();
	await expect(on.getByRole('listitem').first()).toHaveAccessibleName('Harbour portraits');
	const preview = page.getByRole('complementary', { name: 'Preview' });
	await expect(preview.getByRole('listitem').first()).toContainText('Harbour portraits');
	await expect
		.poll(
			async () =>
				((await (await api.get('/me/portfolio')).json()) as { portfolio: Portfolio }).portfolio
					.albumIds
		)
		.toEqual([harbour, coast]);
	await expectAccessible(page);

	// Look and details, previewed live, saved together; a bad value is explained.
	await page.getByRole('button', { name: 'Cinematic' }).click();
	await expect(preview.locator('.portfolio')).toHaveCSS('background-color', 'rgb(18, 18, 18)');
	await page.getByLabel('Introduction').fill('Salt air and long light.');
	await expect(preview.getByText('Salt air and long light.')).toBeVisible();
	await page.getByLabel('Instagram').fill('@saltmarsh');
	await expect(page.getByText('Unsaved changes')).toBeVisible();
	await page.getByRole('button', { name: 'Save changes' }).click();
	await expect(page.getByText('Enter your Instagram name, without the @')).toBeVisible();
	await page.getByLabel('Instagram').fill('saltmarsh');
	await page.getByRole('button', { name: 'Save changes' }).click();
	await expect(page.locator('.save-bar').getByText('Saved.')).toBeVisible();

	const visitor = await page.context().browser()!.newPage({ baseURL: E2E.origin });
	const { portfolio } = (await (await api.get('/me/portfolio')).json()) as { portfolio: Portfolio };
	await visitor.goto(portfolio.address);
	await expect(visitor.getByText('Salt air and long light.')).toBeVisible();
	await expect(visitor.getByRole('link', { name: '@saltmarsh' })).toBeVisible();
	await visitor.close();

	// Both fit a phone: no sideways scrolling, accessible, tap targets of 24 px or more.
	await page.setViewportSize({ width: 375, height: 812 });
	await checkOnPhone(page, 'test-results/portfolio-screen-phone.png');
	await page.goto(portfolio.address);
	await checkOnPhone(page, 'test-results/portfolio-public-phone.png');
	await page.setViewportSize({ width: 1280, height: 800 });

	// The album page's own switch.
	await page.goto(`/albums/${coast}`);
	const panel = page.getByRole('region', { name: 'Portfolio' });
	const box = panel.getByRole('checkbox', { name: 'Show on my portfolio' });
	await expect(box).toBeChecked();
	await box.uncheck();
	await expect
		.poll(async () => (await (await api.get(`/albums/${coast}/portfolio`)).json()) as object)
		.toEqual({ listed: false });
	await page.goto(`/albums/${invite}`);
	await expect(page.getByRole('region', { name: 'Portfolio' })).toContainText(
		"Invite-only albums can't go on your portfolio."
	);
});

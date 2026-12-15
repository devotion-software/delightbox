import { mkdirSync } from 'node:fs';
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import {
	apiToken,
	createAccount,
	expectAccessible,
	expectNoSideways,
	signInWithCode
} from './helpers.ts';
import { makePhoto } from './photos.ts';
import { client, sendAll, type Client } from './upload-api.ts';

// Phase 1 checks (docs/PHASES.md): "two real shoots look clearly different using only
// settings, and both work on a phone". Screenshots go to test-results/phase1/ for a person to
// look at; the assertions check the differences a person would see.

const SHOTS = 'test-results/phase1';
mkdirSync(SHOTS, { recursive: true });

const PHONE = { width: 360, height: 740 };
const COMPUTER = { width: 1280, height: 900 };

type Design = Record<string, unknown> & { colors: Record<string, string> };

async function shoot(
	page: Page,
	api: Client,
	title: string,
	hues: number[],
	change: (d: Design) => Design
) {
	const res = await api.post('/albums', {
		title,
		shootDate: '2026-06-14',
		startingPoint: 'editorial'
	});
	const album = ((await res.json()) as { album: { id: string; design: Design } }).album;
	for (const [i, hue] of hues.entries()) {
		const [w, h] = i % 3 === 1 ? [800, 1200] : [1200, 800];
		const photo = await makePhoto(page, `${title.slice(0, 3)}_${i}.jpg`, {
			width: w,
			height: h,
			gps: false,
			hue
		});
		const up = await sendAll(api, album.id, photo, photo, { width: w, height: h });
		await api.post(`/albums/${album.id}/uploads/${up.photoId}/complete`);
	}
	expect((await api.put(`/albums/${album.id}/design`, change(album.design))).status()).toBe(200);
	const published = await api.post(`/albums/${album.id}/publish`);
	return ((await published.json()) as { galleryPath: string }).galleryPath;
}

const css = (l: Locator, prop: string) =>
	l.evaluate((el, p) => getComputedStyle(el).getPropertyValue(p), prop);

/** How the gallery looks, as numbers a test can compare. */
async function looks(page: Page) {
	const body = page.locator('.gallery, main').first();
	const photos = page.getByRole('button', { name: /^Open / });
	await expect(photos.first()).toBeVisible();
	const boxes = await photos.evaluateAll((els) =>
		els.slice(0, 6).map((e) => {
			const r = e.getBoundingClientRect();
			return {
				x: Math.round(r.x),
				y: Math.round(r.y),
				w: Math.round(r.width),
				h: Math.round(r.height)
			};
		})
	);
	return {
		background: await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
		gallery: await css(body, 'background-color'),
		heading: await css(page.getByRole('heading', { level: 1 }), 'font-family'),
		side: await page.locator('aside').count(),
		widths: new Set(boxes.map((b) => b.w)).size,
		heights: new Set(boxes.map((b) => b.h)).size
	};
}

test('two shoots look clearly different using only settings, on a computer and a phone', async ({
	page,
	request
}) => {
	test.setTimeout(120_000);
	const account = await createAccount('Saltmarsh Photography');
	const api = client(request, await apiToken(account.email));
	// Both start from the same starting point; only settings differ.
	const wedding = await shoot(page, api, 'Harbour wedding', [20, 35, 50, 10, 40, 25], (d) => ({
		...d,
		welcomeMessage: 'Thank you for a wonderful day by the sea.'
	}));
	const market = await shoot(page, api, 'Night market', [200, 230, 260, 280, 190, 300], (d) => ({
		...d,
		colors: { background: '#121212', text: '#f2f2f0', accent: '#f2d16b' },
		fonts: { heading: 'Space Grotesk', body: 'Manrope' },
		menu: 'side',
		grid: 'masonry',
		masonryDirection: 'rows',
		photoHeight: 220,
		gap: 4,
		radius: 0,
		align: 'left',
		titleSize: 56
	}));

	const visitor = await (await page.context().browser()!.newContext()).newPage();
	const seen: Record<string, Awaited<ReturnType<typeof looks>>> = {};
	for (const [name, path] of [
		['wedding', wedding],
		['market', market]
	] as const) {
		for (const [size, viewport] of [
			['computer', COMPUTER],
			['phone', PHONE]
		] as const) {
			await visitor.setViewportSize(viewport);
			await visitor.goto(path);
			const l = await looks(visitor);
			seen[`${name}-${size}`] = l;
			await expectNoSideways(visitor);
			await expectAccessible(visitor);
			await visitor.screenshot({ path: `${SHOTS}/${name}-${size}.png`, fullPage: true });
		}
	}

	const [w, m] = [seen['wedding-computer'], seen['market-computer']];
	expect(w.gallery).not.toBe(m.gallery);
	expect(w.heading).toMatch(/Cormorant Garamond/);
	expect(m.heading).toMatch(/Space Grotesk/);
	// A side column for one, a top menu for the other.
	expect(m.side).toBeGreaterThan(w.side);
	// Masonry columns share widths; masonry rows share heights.
	expect(w.widths).toBe(1);
	expect(w.heights).toBeGreaterThan(1);
	expect(m.heights).toBeLessThan(m.widths);
	await visitor.context().close();
});

// --- Every page on a phone -------------------------------------------------------------

/**
 * Controls smaller than 24 × 24 CSS pixels (WCAG 2.2 target size, AA). Links inside running
 * text are allowed, as WCAG allows.
 */
async function smallTargets(page: Page) {
	return page.evaluate(() => {
		const targets = document.querySelectorAll<HTMLElement>(
			'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab]'
		);
		const small: string[] = [];
		for (const el of targets) {
			const style = getComputedStyle(el);
			if (style.visibility === 'hidden' || style.display === 'none') continue;
			const r = el.getBoundingClientRect();
			if (r.width === 0 && r.height === 0) continue;
			// Visually hidden controls (radio and file inputs) are clicked through their label.
			if (style.opacity === '0' || (r.width <= 1 && r.height <= 1)) continue;
			if (el.tagName === 'A' && el.closest('p, li > p, .prose')) continue;
			if (r.width < 24 || r.height < 24)
				small.push(
					`${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}" ${Math.round(r.width)}×${Math.round(r.height)}`
				);
		}
		return small;
	});
}

async function checkPhone(page: Page, name: string) {
	await expectNoSideways(page);
	await expectAccessible(page);
	expect(await smallTargets(page), `small tap targets on ${name}`).toEqual([]);
	await page.screenshot({ path: `${SHOTS}/phone-${name}.png`, fullPage: true });
}

async function album(page: Page, request: APIRequestContext) {
	const account = await createAccount('Thistle & Pine');
	const token = await apiToken(account.email);
	const api = client(request, token);
	const res = await api.post('/albums', { title: 'Autumn portraits', shootDate: '2026-10-03' });
	const albumId = ((await res.json()) as { album: { id: string } }).album.id;
	for (const hue of [30, 90]) {
		const photo = await makePhoto(page, `PH_${hue}.jpg`, {
			width: 1200,
			height: 800,
			gps: false,
			hue
		});
		const up = await sendAll(api, albumId, photo, photo, { width: 1200, height: 800 });
		await api.post(`/albums/${albumId}/uploads/${up.photoId}/complete`);
	}
	return { ...account, api, albumId };
}

test('every photographer page works on a phone', async ({ page, request }) => {
	test.setTimeout(180_000);
	await page.setViewportSize(PHONE);
	for (const path of ['/', '/signin']) {
		await page.goto(path);
		await checkPhone(page, path === '/' ? 'home' : 'signin');
	}

	const a = await album(page, request);
	await signInWithCode(page, a.email);
	for (const [name, path] of [
		['dashboard', '/dashboard'],
		['album', `/albums/${a.albumId}`],
		['branding', '/account/branding'],
		['security', '/account/security']
	]) {
		await page.goto(path);
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await checkPhone(page, name);
	}
	for (const step of [
		'organise',
		'start',
		'colours',
		'fonts',
		'layout',
		'page',
		'access',
		'actions'
	]) {
		await page.goto(`/albums/${a.albumId}/design?step=${step}`);
		await expect(page.getByRole('heading', { level: 2 })).toBeVisible();
		await checkPhone(page, `editor-${step}`);
	}
	// The preview opens over the questions on a phone.
	await page
		.getByRole('button', { name: /preview/i })
		.first()
		.click();
	await expect(
		page.frameLocator('iframe[title="Preview of the gallery"]').getByRole('heading', { level: 1 })
	).toBeVisible();
	await expectNoSideways(page);
	await page.screenshot({ path: `${SHOTS}/phone-editor-preview.png` });
});

test('every client page works on a phone', async ({ page, request }) => {
	test.setTimeout(120_000);
	const a = await album(page, request);
	const path = (
		(await (await a.api.post(`/albums/${a.albumId}/publish`)).json()) as {
			galleryPath: string;
		}
	).galleryPath;
	const visitor = await (await page.context().browser()!.newContext({ viewport: PHONE })).newPage();

	await visitor.goto(path);
	await expect(visitor.getByRole('heading', { level: 1, name: 'Autumn portraits' })).toBeVisible();
	await checkPhone(visitor, 'gallery');
	await visitor
		.getByRole('button', { name: /^Open / })
		.first()
		.click();
	await expect(visitor.getByRole('dialog')).toBeVisible();
	await expectNoSideways(visitor);
	await expectAccessible(visitor);
	await visitor.screenshot({ path: `${SHOTS}/phone-viewer.png` });

	for (const access of [
		{ mode: 'pin', name: 'locked-pin' },
		{ mode: 'password', password: 'falling leaves', name: 'locked-password' },
		{ mode: 'invite_emails', name: 'locked-email' },
		{ mode: 'invite_link', name: 'locked-link' }
	]) {
		const { name, ...body } = access;
		expect((await a.api.put(`/albums/${a.albumId}/access`, body)).status()).toBe(200);
		await visitor.context().clearCookies();
		await visitor.goto(path);
		await expect(visitor.getByRole('heading', { level: 1 })).toBeVisible();
		await checkPhone(visitor, name);
	}
	await visitor.context().close();
});

// --- Sign-in on every photographer endpoint ------------------------------------------------

test('every photographer endpoint in the API document refuses requests without sign-in', async ({
	request
}) => {
	const doc = (await (await request.get('/api/v1/openapi.json')).json()) as {
		paths: Record<string, Record<string, unknown>>;
	};
	const PUBLIC = /^\/api\/v1\/(auth\/|health$|signup$|openapi\.json$|galleries\/)/;
	const METHODS = ['get', 'post', 'put', 'patch', 'delete'];
	const checked: string[] = [];
	for (const [path, item] of Object.entries(doc.paths)) {
		if (PUBLIC.test(path)) continue;
		const url = path.replace(/\{[^}]+\}/g, 'abcdefghijklmnopqrstuvwxy');
		for (const method of METHODS.filter((m) => m in item)) {
			const res = await request.fetch(url, {
				method,
				headers: { 'content-type': 'application/json' },
				data: method === 'get' || method === 'delete' ? undefined : '{}'
			});
			expect(res.status(), `${method.toUpperCase()} ${path}`).toBe(401);
			checked.push(`${method} ${path}`);
		}
	}
	expect(checked.length).toBeGreaterThanOrEqual(50);
});

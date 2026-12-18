import { readFileSync } from 'node:fs';
import { chromium, expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { E2E } from './env.ts';
import {
	createAccount,
	expectAccessible,
	query,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { stored, type TestPhoto } from './photos.ts';

// HEIC previews through the computer's own HEVC decoder (file types step 4, owner 18 Dec
// 2026: device decoders only). Google Chrome has one on Macs and most PCs; the Chromium that
// Playwright ships has none, so it shows what happens without one. The files are real HEIC
// files from macOS: four coloured quarters, 1200 × 800 in a grid of six tiles, and one turned
// a quarter anticlockwise (its `irot` set).

test.beforeEach(() => resetRateLimits());

const heic = (name: string, from: string, quarterTurns = 0): TestPhoto => {
	const buffer = readFileSync(new URL(`../src/lib/heic/test-files/${from}`, import.meta.url));
	if (quarterTurns) buffer[buffer.indexOf('irot') + 4] = quarterTurns;
	return { name, mimeType: 'image/heic', buffer };
};

async function newAlbum(page: Page, email: string, title: string) {
	await page.goto('/signin');
	await signInWithCode(page, email);
	await page.getByRole('button', { name: 'Create new album' }).first().click();
	const dialog = page.getByRole('dialog', { name: 'New album' });
	await dialog.getByLabel('Title', { exact: true }).fill(title);
	await dialog.getByRole('button', { name: 'Create album' }).click();
	await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
	return page.url().split('/').pop()!;
}

type Row = {
	filename: string;
	has_preview: number;
	width: number;
	height: number;
	preview_key: string;
};
const rows = (albumId: string) =>
	query<Row>(
		'SELECT filename, has_preview, width, height, preview_key FROM photo WHERE album_id = ? ORDER BY position',
		[albumId]
	);

/** The colour at a point of a stored preview, as [r, g, b]. */
async function colourAt(key: string, x: number, y: number) {
	const { data, info } = await sharp(Buffer.from((await stored(key))!))
		.raw()
		.toBuffer({ resolveWithObject: true });
	const at =
		(Math.round(y * (info.height - 1)) * info.width + Math.round(x * (info.width - 1))) *
		info.channels;
	return [data[at], data[at + 1], data[at + 2]];
}
const near = (actual: number[], expected: number[]) =>
	expect(Math.max(...actual.map((v, i) => Math.abs(v - expected[i]))), String(actual)).toBeLessThan(
		30
	);
const RED = [220, 30, 30];
const GREEN = [30, 200, 40];
const BLUE = [30, 60, 220];
const WHITE = [240, 240, 240];

test('Chrome makes HEIC previews with the computer’s HEVC decoder', async () => {
	const browser = await chromium.launch({ channel: 'chrome' }).catch(() => null);
	test.skip(!browser, 'Google Chrome is not installed here');
	const context = await browser!.newContext({ baseURL: E2E.origin });
	const page = await context.newPage();
	try {
		const supported = await page
			.goto('/')
			.then(() =>
				page.evaluate(
					async () =>
						typeof VideoDecoder !== 'undefined' &&
						(await VideoDecoder.isConfigSupported({ codec: 'hvc1.3.E.L90.B0' })).supported
				)
			);
		test.skip(!supported, 'This computer has no HEVC decoder Chrome can use');

		const { email } = await createAccount('Heron Studio');
		const albumId = await newAlbum(page, email, 'Phone photos');
		await page
			.locator('input[type=file]')
			.setInputFiles([heic('IMG_0001.HEIC', 'grid.heic'), heic('IMG_0002.HEIC', 'grid.heic', 1)]);
		await expect(page.getByRole('region', { name: 'Uploads' }).getByRole('status')).toHaveText(
			/2 photos uploaded/,
			{ timeout: 60_000 }
		);
		await expect(page.getByRole('list', { name: 'Album photos' }).locator('img')).toHaveCount(2);
		await expectAccessible(page);

		const [upright, turned] = await rows(albumId);
		expect(upright).toMatchObject({ has_preview: 1, width: 1200, height: 800 });
		// Every tile in its place: the quarters' colours, with the tiles' overhang cut off.
		near(await colourAt(upright.preview_key, 0.1, 0.1), RED);
		near(await colourAt(upright.preview_key, 0.9, 0.1), GREEN);
		near(await colourAt(upright.preview_key, 0.1, 0.9), BLUE);
		near(await colourAt(upright.preview_key, 0.9, 0.9), WHITE);
		near(await colourAt(upright.preview_key, 1, 1), WHITE);

		// A quarter turn anticlockwise: the top right (green) is now the top left.
		expect(turned).toMatchObject({ has_preview: 1, width: 800, height: 1200 });
		near(await colourAt(turned.preview_key, 0.1, 0.1), GREEN);
		near(await colourAt(turned.preview_key, 0.9, 0.1), WHITE);
		near(await colourAt(turned.preview_key, 0.1, 0.9), RED);
		near(await colourAt(turned.preview_key, 0.9, 0.9), BLUE);
	} finally {
		await context.close();
		await browser!.close();
	}
});

test('without an HEVC decoder, a HEIC photo uploads as a file and the uploader says why', async ({
	page
}) => {
	const { email } = await createAccount('Wren Studio');
	const albumId = await newAlbum(page, email, 'No decoder');
	const hasDecoder = await page.evaluate(
		async () =>
			typeof VideoDecoder !== 'undefined' &&
			(await VideoDecoder.isConfigSupported({ codec: 'hvc1.3.E.L90.B0' })).supported
	);
	test.skip(!!hasDecoder, 'This browser has an HEVC decoder');

	await page.locator('input[type=file]').setInputFiles([heic('IMG_0003.HEIC', 'small.heic')]);
	const uploads = page.getByRole('region', { name: 'Uploads' });
	await expect(uploads.getByRole('status')).toHaveText(/1 photo uploaded/, { timeout: 30_000 });
	await expect(uploads.getByText('No preview: this browser cannot read HEIC photos')).toBeVisible();
	const [row] = await rows(albumId);
	expect(row).toMatchObject({ has_preview: 0 });
	await expect(
		page.getByRole('list', { name: 'Album photos' }).getByRole('img', { name: /IMG_0003\.HEIC/ })
	).toBeVisible();
});

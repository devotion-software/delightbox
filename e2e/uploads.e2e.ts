import { expect, test, type Page } from '@playwright/test';
import { readJpeg } from '../src/lib/jpeg/read.ts';
import {
	createAccount,
	expectAccessible,
	expectNoSideways,
	photoRows,
	signInWithCode
} from './helpers.ts';
import { addFilesAsOnDisk, makePhoto, stored } from './photos.ts';

async function albumPage(page: Page, title = 'Wedding') {
	const { email } = await createAccount();
	await page.goto('/signin');
	await signInWithCode(page, email);
	await page.getByRole('button', { name: 'Create new album' }).first().click();
	const dialog = page.getByRole('dialog', { name: 'New album' });
	await dialog.getByLabel('Title', { exact: true }).fill(title);
	await dialog.getByRole('button', { name: 'Create album' }).click();
	await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
	return page.url().split('/').pop()!;
}

const fileInput = (page: Page) => page.locator('input[type=file]');
const uploads = (page: Page) => page.getByRole('region', { name: 'Uploads' });
const grid = (page: Page) => page.getByRole('list', { name: 'Album photos' }).getByRole('listitem');

test('uploads photos with location removed, makes previews, and shows them', async ({ page }) => {
	const albumId = await albumPage(page);
	await expectAccessible(page);

	const photos = [
		await makePhoto(page, 'IMG_0001.jpg', { width: 3000, height: 2000, gps: true, hue: 20 }),
		await makePhoto(page, 'IMG_0002.jpg', { gps: true, padTo: 17 * 1024 * 1024, hue: 140 }),
		await makePhoto(page, 'IMG_0003.jpg', { gps: false, hue: 260 })
	];
	await fileInput(page).setInputFiles(photos);
	await expect(uploads(page).getByRole('status')).toHaveText(/3 photos uploaded/, {
		timeout: 30_000
	});
	await expect(grid(page)).toHaveCount(3);
	await expect(page.getByText('3 photos · ', { exact: false }).first()).toBeVisible();

	// Thumbnails really load (expiring links from the private bucket).
	for (const img of await grid(page).locator('img').all()) {
		await expect
			.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth))
			.toBeGreaterThan(0);
	}
	// The first photo to finish becomes the cover.
	await expect(grid(page).filter({ hasText: 'Cover' })).toHaveCount(1);

	// What was stored: no location in originals; previews and thumbnails at the right sizes.
	const rows = await photoRows(albumId);
	expect(rows.map((r) => r.filename)).toEqual(['IMG_0001.jpg', 'IMG_0002.jpg', 'IMG_0003.jpg']);
	for (const row of rows) {
		const original = readJpeg((await stored(row.original_key))!);
		expect(original).toMatchObject({
			exifGps: false,
			xmpGps: false,
			takenAt: '2026-06-14T13:05:00'
		});
	}
	const first = rows[0];
	expect(readJpeg((await stored(first.preview_key))!)).toMatchObject({ width: 2560, height: 1707 });
	expect(readJpeg((await stored(first.thumb_key))!)).toMatchObject({ width: 800, height: 533 });
	// The large one arrived whole (in parts).
	expect((await stored(rows[1].original_key))!.length).toBe(photos[1].buffer.length);
	await expectAccessible(page);

	// The dashboard card shows the cover photo.
	await page.getByRole('link', { name: '← Albums' }).click();
	const card = page.getByRole('list', { name: 'Albums' }).getByRole('listitem');
	await expect(card).toContainText('3 photos');
	await expect(card.locator('img')).toHaveCount(1);
});

test('skips duplicates, takes any other file as it is, and explains a broken JPEG', async ({
	page
}) => {
	await albumPage(page);
	const photo = await makePhoto(page, 'IMG_0001.jpg', { gps: false });
	await fileInput(page).setInputFiles([photo]);
	await expect(uploads(page).getByRole('status')).toHaveText(/1 photo uploaded/);

	// Text named .jpg: not a JPEG, so it goes up as a file, shown as a tile.
	const notes = { name: 'scan.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a photo') };
	// Starts like a JPEG but stops: cannot be read, so it is refused.
	const broken = {
		name: 'broken.jpg',
		mimeType: 'image/jpeg',
		buffer: Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x40, 0x00, 1, 2, 3])
	};
	await fileInput(page).setInputFiles([photo, notes, broken]);
	const list = uploads(page).getByRole('listitem');
	await expect(list.filter({ hasText: 'broken.jpg' })).toContainText('could not be read');
	await expect(list.filter({ hasText: 'IMG_0001.jpg' }).last()).toContainText(
		'Already in this album'
	);
	await expect(grid(page)).toHaveCount(2);
	await expect(grid(page).getByRole('img', { name: 'scan.jpg, a JPG file' })).toBeVisible();
	// Not retryable: no Retry button for the broken file.
	await expect(uploads(page).getByRole('button', { name: 'Retry broken.jpg' })).toHaveCount(0);
});

test('select photos to change the cover or delete them', async ({ page }) => {
	const albumId = await albumPage(page);
	await fileInput(page).setInputFiles([
		await makePhoto(page, 'A.jpg', { gps: false, hue: 10 }),
		await makePhoto(page, 'B.jpg', { gps: false, hue: 120 }),
		await makePhoto(page, 'C.jpg', { gps: false, hue: 240 })
	]);
	await expect(grid(page)).toHaveCount(3, { timeout: 20_000 });

	// The first photo to finish is the cover; pick another one.
	const cover = (await grid(page).filter({ hasText: 'Cover' }).innerText()).match(/[ABC]\.jpg/)![0];
	const [chosen, ...others] = ['A.jpg', 'B.jpg', 'C.jpg'].filter((n) => n !== cover).concat(cover);
	await page.getByRole('checkbox', { name: chosen }).check();
	await page.getByRole('button', { name: 'Use as cover' }).click();
	await expect(page.getByText('Cover changed.')).toBeVisible();
	await expect(grid(page).filter({ hasText: 'Cover' })).toContainText(chosen);

	for (const name of others) await page.getByRole('checkbox', { name }).check();
	await page.getByRole('button', { name: 'Delete', exact: true }).click();
	const dialog = page.getByRole('dialog', { name: 'Delete 2 photos?' });
	await expectAccessible(page);
	await dialog.getByRole('button', { name: 'Delete for good' }).click();
	await expect(page.getByText('2 photos deleted.')).toBeVisible();
	await expect(grid(page)).toHaveCount(1);
	expect((await photoRows(albumId)).map((r) => r.filename)).toEqual([chosen]);
});

test('an upload cut off by a reload carries on when the same file is added again', async ({
	page
}) => {
	const albumId = await albumPage(page);
	const big = await makePhoto(page, 'IMG_BIG.jpg', { gps: false, padTo: 17 * 1024 * 1024 });

	// Let the first part through, then the connection "drops".
	let parts = 0;
	await page.route(/partNumber=/, async (route) => {
		if (route.request().method() === 'PUT' && ++parts > 1)
			return route.abort('internetdisconnected');
		return route.continue();
	});
	const modified = Date.parse('2026-06-14T18:00:00Z');
	await addFilesAsOnDisk(page, [big], modified);
	await expect.poll(() => parts, { timeout: 20_000 }).toBeGreaterThan(1);
	page.on('dialog', (d) => void d.accept()); // "leave page?" while uploading
	await page.unrouteAll({ behavior: 'ignoreErrors' });
	await page.reload();

	await expect(page.getByText('1 upload from an earlier visit did not finish')).toBeVisible();
	await addFilesAsOnDisk(page, [big], modified);
	await expect(uploads(page).getByRole('status')).toHaveText(/1 photo uploaded/, {
		timeout: 30_000
	});
	const rows = await photoRows(albumId);
	expect(rows.map((r) => [r.filename, r.upload_status])).toEqual([['IMG_BIG.jpg', 'ready']]);
	expect((await stored(rows[0].original_key))!.length).toBe(big.buffer.length);
});

test('the album can keep location data', async ({ page }) => {
	const albumId = await albumPage(page);
	await page.getByLabel("Keep location data in this album's photos").check();
	await expect(page.getByText('Location data will be kept')).toBeVisible();
	await fileInput(page).setInputFiles([await makePhoto(page, 'IMG_GPS.jpg', { gps: true })]);
	await expect(uploads(page).getByRole('status')).toHaveText(/1 photo uploaded/);
	const [row] = await photoRows(albumId);
	expect(readJpeg((await stored(row.original_key))!).exifGps).toBe(true);
});

test('fits a phone screen', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await albumPage(page, 'A long album title on a small phone screen');
	await fileInput(page).setInputFiles([
		await makePhoto(page, 'a_rather_long_file_name_from_the_camera_0001.jpg', { gps: false })
	]);
	await expect(grid(page)).toHaveCount(1, { timeout: 20_000 });
	await expectNoSideways(page);
});

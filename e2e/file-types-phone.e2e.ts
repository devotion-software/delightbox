import { mkdirSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
	apiToken,
	checkOnPhone,
	createAccount,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { makePhoto } from './photos.ts';
import { client } from './upload-api.ts';

// File types step 5 (18 Dec 2026): every screen the file-types work added or changed, on a
// phone. Each stop checks for sideways scrolling, accessibility and small tap targets, and
// saves a screenshot to test-results/file-types-phone/ to look at.

const SHOTS = 'test-results/file-types-phone';
mkdirSync(SHOTS, { recursive: true });
const PHONE = { width: 360, height: 740 };
const shot = (page: Page, name: string) => checkOnPhone(page, `${SHOTS}/${name}.png`);

test.beforeEach(() => resetRateLimits());

const pdf = {
	name: 'Order form for the wedding party.pdf',
	mimeType: 'application/pdf',
	buffer: Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << >>\n%%EOF\n')
};
const heic = {
	name: 'IMG_4821.HEIC',
	mimeType: 'image/heic',
	buffer: readFileSync(new URL('../src/lib/heic/test-files/small.heic', import.meta.url))
};

test('on iPhone and iPad the uploader says how to keep originals', async ({ browser }) => {
	const { email } = await createAccount('Cove Studio');
	const iphone = await browser.newContext({
		viewport: PHONE,
		userAgent:
			'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1'
	});
	const page = await iphone.newPage();
	await page.goto('/signin');
	await signInWithCode(page, email);
	await page.getByRole('button', { name: 'Create new album' }).first().click();
	const dialog = page.getByRole('dialog', { name: 'New album' });
	await dialog.getByLabel('Title', { exact: true }).fill('From my phone');
	await dialog.getByRole('button', { name: 'Create album' }).click();
	await expect(
		page.getByText(/photos picked from your Photo Library are turned into JPEGs/)
	).toBeVisible();
	await shot(page, '00-uploader-iphone');
	await iphone.close();
});

test('the file-types screens fit a phone', async ({ page, request }) => {
	test.setTimeout(120_000);
	const { email } = await createAccount('Juniper & Vale Photography');
	await page.setViewportSize(PHONE);
	await page.goto('/signin');
	await signInWithCode(page, email);

	// Account → Uploads: the default for new albums.
	await page.goto('/account/uploads');
	await expect(page.getByRole('heading', { level: 1, name: 'Uploads' })).toBeVisible();
	await page.getByLabel('Remove everything').check();
	await expect(page.getByText('New albums: all metadata removed.')).toBeVisible();
	await shot(page, '01-account-uploads');

	// A new album: the Metadata panel.
	await page.goto('/dashboard');
	await page.getByRole('button', { name: 'Create new album' }).first().click();
	const dialog = page.getByRole('dialog', { name: 'New album' });
	await dialog.getByLabel('Title', { exact: true }).fill('Harbour wedding');
	await dialog.getByRole('button', { name: 'Create album' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Harbour wedding' })).toBeVisible();
	const albumId = page.url().split('/').pop()!;
	// Not an iPhone: no note about the Photo Library.
	await expect(page.getByTestId('ios-originals')).toHaveCount(0);
	await page.getByRole('heading', { name: 'Metadata' }).scrollIntoViewIfNeeded();
	await shot(page, '02-album-metadata');

	// Uploading: a JPEG, a PDF (no preview) and a HEIC this Chromium cannot decode (a note).
	const photo = await makePhoto(page, 'DSC_0042.jpg', { width: 1200, height: 800, gps: false });
	await page.locator('input[type=file]').setInputFiles([photo, pdf, heic]);
	const uploads = page.getByRole('region', { name: 'Uploads' });
	await expect(uploads.getByRole('status')).toHaveText(/3 photos uploaded/, { timeout: 60_000 });
	await uploads.scrollIntoViewIfNeeded();
	await shot(page, '03-uploader-notes');

	// The grid: tiles, a selection with what clients can do, and print JPEG.
	const api = client(request, await apiToken(email));
	await api.patch('/me/selling', {
		onlinePayment: false,
		paymentInstructions: 'Bank transfer to 12-34-56 12345678, with your order number.'
	});
	await api.put('/me/price-list', {
		postagePence: 350,
		products: [
			{
				name: 'Print',
				sizes: [{ label: '', unit: 'in', widthTenths: 60, heightTenths: 40, pricePence: 900 }]
			}
		]
	});
	expect(
		(await api.patch(`/albums/${albumId}`, { downloadMode: 'paid', photoPricePence: 300 })).status()
	).toBe(200);
	expect((await api.patch(`/albums/${albumId}`, { printOrdersEnabled: true })).status()).toBe(200);
	await page.reload();
	const tiles = page.getByRole('list', { name: 'Album photos' }).getByRole('listitem');
	await expect(tiles).toHaveCount(3);
	await tiles.nth(1).getByRole('checkbox').check();
	await page.getByLabel('What clients can do with them').selectOption('View only');
	await page.getByRole('button', { name: 'Apply' }).click();
	await expect(tiles.nth(1).getByText('View only')).toBeVisible();
	await tiles.nth(1).getByRole('checkbox').uncheck();
	await tiles.nth(0).getByRole('checkbox').check();
	await page.locator('.toolbar').scrollIntoViewIfNeeded();
	await shot(page, '04-grid-selection');
	await tiles.nth(0).getByRole('checkbox').uncheck();
	await shot(page, '05-grid-labels');

	// The client's gallery: a view-only file in the viewer, and a photo for sale.
	const published = await api.post(`/albums/${albumId}/publish`);
	const { galleryPath } = (await published.json()) as { galleryPath: string };
	await page.goto(galleryPath);
	await page.getByRole('button', { name: `Open ${pdf.name}` }).click();
	const viewer = page.getByRole('dialog', { name: pdf.name });
	await expect(viewer.getByRole('button', { name: /Add to basket/ })).toBeHidden();
	await shot(page, '06-viewer-view-only');
	await page.screenshot({ path: `${SHOTS}/06b-viewer-viewport.png` });
	await viewer.getByRole('button', { name: 'Previous' }).click();
	await expect(
		page
			.getByRole('dialog', { name: 'DSC_0042.jpg' })
			.getByRole('button', { name: /Add to basket/ })
	).toBeVisible();
	// Every control is on the screen without scrolling.
	const forSale = page.getByRole('dialog', { name: 'DSC_0042.jpg' });
	for (const name of [/Add to basket/, /Order a print/, 'Close'])
		await expect(forSale.getByRole('button', { name })).toBeInViewport({ ratio: 1 });
	await shot(page, '07-viewer-for-sale');
	await page.screenshot({ path: `${SHOTS}/07b-viewer-viewport.png` });
});

import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { readJpeg } from '../src/lib/jpeg/read.ts';
import {
	apiToken,
	createAccount,
	expectAccessible,
	query,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { makePhoto, stored, type TestPhoto } from './photos.ts';
import { client } from './upload-api.ts';

// Any file may be uploaded (owner, 17 Dec 2026): originals are stored and downloaded exactly
// as uploaded; the browser makes a preview where it can (here PNG, and a camera raw file's
// embedded JPEG), and anything else shows as a file tile that clients can still download.

test.beforeEach(() => resetRateLimits());

const fileInput = (page: Page) => page.locator('input[type=file]');
const uploads = (page: Page) => page.getByRole('region', { name: 'Uploads' });
const grid = (page: Page) => page.getByRole('list', { name: 'Album photos' }).getByRole('listitem');

/** A PNG drawn by the browser. */
async function makePng(page: Page, name: string): Promise<TestPhoto> {
	const bytes = await page.evaluate(async () => {
		const canvas = new OffscreenCanvas(900, 600);
		const c = canvas.getContext('2d')!;
		c.fillStyle = 'hsl(150 40% 60%)';
		c.fillRect(0, 0, 900, 600);
		const blob = await canvas.convertToBlob({ type: 'image/png' });
		return Array.from(new Uint8Array(await blob.arrayBuffer()));
	});
	return { name, mimeType: 'image/png', buffer: Buffer.from(bytes) };
}

/**
 * A stand-in for a camera raw file: a TIFF header recording that the camera was turned on
 * its side (orientation 6), sensor data, and the full-size JPEG cameras embed.
 */
async function makeRaw(page: Page, name: string): Promise<TestPhoto> {
	const tiff = Buffer.alloc(26);
	tiff.write('II*\0', 0, 'latin1');
	tiff.writeUInt32LE(8, 4);
	tiff.writeUInt16LE(1, 8);
	tiff.writeUInt16LE(0x0112, 10);
	tiff.writeUInt16LE(3, 12);
	tiff.writeUInt32LE(1, 14);
	tiff.writeUInt16LE(6, 18);
	const embedded = await makePhoto(page, 'embedded.jpg', { width: 1200, height: 800, gps: false });
	const sensor = Buffer.alloc(300_000, 0x3c);
	return {
		name,
		mimeType: 'application/octet-stream',
		buffer: Buffer.concat([tiff, sensor, embedded.buffer, sensor])
	};
}

/** A 16-bit LZW TIFF, as scanners and editors save them; Chromium cannot decode TIFF itself. */
const makeTiff = async (name: string): Promise<TestPhoto> => ({
	name,
	mimeType: 'image/tiff',
	buffer: await sharp({ create: { width: 600, height: 400, channels: 3, background: '#a67' } })
		.toColourspace('rgb16')
		.tiff({ compression: 'lzw' })
		.toBuffer()
});

const pdf = {
	name: 'Order form.pdf',
	mimeType: 'application/pdf',
	buffer: Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << >>\n%%EOF\n')
};

type Row = {
	filename: string;
	mime_type: string;
	has_preview: number;
	width: number;
	height: number;
	original_key: string;
	preview_key: string;
};

test('any file uploads unchanged, with a preview where the browser can make one', async ({
	page,
	request
}) => {
	const { email } = await createAccount('Fern Studio');
	await page.goto('/signin');
	await signInWithCode(page, email);
	await page.getByRole('button', { name: 'Create new album' }).first().click();
	const dialog = page.getByRole('dialog', { name: 'New album' });
	await dialog.getByLabel('Title', { exact: true }).fill('Everything');
	await dialog.getByRole('button', { name: 'Create album' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Everything' })).toBeVisible();
	const albumId = page.url().split('/').pop()!;

	const files = [
		await makePng(page, 'Logo board.png'),
		await makeRaw(page, 'DSC_0042.NEF'),
		pdf,
		await makeTiff('Scan 1.tif')
	];
	await fileInput(page).setInputFiles(files);
	await expect(uploads(page).getByRole('status')).toHaveText(/4 photos uploaded/, {
		timeout: 30_000
	});
	await expect(grid(page)).toHaveCount(4);
	await expect(grid(page).locator('img')).toHaveCount(3);
	await expect(grid(page).getByRole('img', { name: 'Order form.pdf, a PDF file' })).toBeVisible();
	await expectAccessible(page);

	const rows = await query<Row>(
		'SELECT filename, mime_type, has_preview, width, height, original_key, preview_key FROM photo WHERE album_id = ? ORDER BY position',
		[albumId]
	);
	expect(rows.map((r) => [r.filename, r.has_preview])).toEqual([
		['Logo board.png', 1],
		['DSC_0042.NEF', 1],
		['Order form.pdf', 0],
		['Scan 1.tif', 1]
	]);
	expect(rows[3]).toMatchObject({ mime_type: 'image/tiff', width: 600, height: 400 });
	expect(rows[0].mime_type).toBe('image/png');
	expect(['image/tiff', 'image/x-nikon-nef']).toContain(rows[1].mime_type);
	expect(rows[2].mime_type).toBe('application/pdf');
	// Originals exactly as uploaded.
	for (const [i, row] of rows.entries()) {
		expect(
			Buffer.from((await stored(row.original_key))!).equals(files[i].buffer),
			row.filename
		).toBe(true);
	}
	// The raw file's preview is its embedded JPEG, turned upright as the camera recorded.
	expect(rows[1]).toMatchObject({ width: 800, height: 1200 });
	expect(readJpeg((await stored(rows[1].preview_key))!)).toMatchObject({
		width: 800,
		height: 1200
	});
	expect(rows[0]).toMatchObject({ width: 900, height: 600 });
	// No preview stored for the PDF.
	expect(await stored(rows[2].preview_key)).toBeNull();

	// A client sees the file as a tile, opens it, and downloads it unchanged.
	const api = client(request, await apiToken(email));
	const published = await api.post(`/albums/${albumId}/publish`);
	const { galleryPath } = (await published.json()) as { galleryPath: string };
	await page.goto(galleryPath);
	await expect(page.getByRole('img', { name: 'Order form.pdf, a PDF file' })).toBeVisible();
	await page.getByRole('button', { name: 'Open Order form.pdf' }).click();
	const viewer = page.getByRole('dialog', { name: 'Order form.pdf' });
	await expect(viewer.getByRole('img', { name: 'Order form.pdf, a PDF file' })).toBeVisible();
	await expectAccessible(page);
	const [download] = await Promise.all([
		page.waitForEvent('download'),
		viewer.getByRole('link', { name: 'Download Order form.pdf' }).click()
	]);
	expect(download.suggestedFilename()).toBe('Order form.pdf');
	expect((await readFile(await download.path())).equals(pdf.buffer)).toBe(true);
});

test('a file the server reads as something else than a JPEG is not taken as one', async ({
	request
}) => {
	const { email } = await createAccount('Strict Fern');
	const api = client(request, await apiToken(email));
	const albumId = (
		(await (await api.post('/albums', { title: 'Mixed' })).json()) as {
			album: { id: string };
		}
	).album.id;
	const body = Buffer.from('not really a photo');
	const start = (contentType: string) =>
		api.post(`/albums/${albumId}/uploads`, {
			filename: `scan-${contentType.length}.jpg`,
			fingerprint: `f-${contentType.length}`,
			originalBytes: body.length,
			contentType,
			hasPreview: false,
			previewBytes: 0,
			thumbBytes: 0,
			width: 0,
			height: 0
		});
	const put = (url: string, type: string) =>
		request.put(url, { data: body, headers: { 'content-type': type } });

	// Sent as a JPEG: refused, as it is not one.
	const asJpeg = (await (await start('image/jpeg')).json()) as {
		upload: { photoId: string; original: { url: string; contentType: string }; preview: null };
	};
	expect(asJpeg.upload.preview).toBeNull();
	await put(asJpeg.upload.original.url, asJpeg.upload.original.contentType);
	const refused = await api.post(`/albums/${albumId}/uploads/${asJpeg.upload.photoId}/complete`);
	expect(refused.status()).toBe(422);
	expect(await refused.json()).toMatchObject({ reason: 'not_jpeg' });

	// Sent as any other file: taken as it is, type unknown.
	const asFile = (await (await start('application/octet-stream')).json()) as {
		upload: { photoId: string; original: { url: string; contentType: string } };
	};
	expect(asFile.upload.original.contentType).toBe('application/octet-stream');
	await put(asFile.upload.original.url, asFile.upload.original.contentType);
	const done = await api.post(`/albums/${albumId}/uploads/${asFile.upload.photoId}/complete`);
	expect(done.status()).toBe(200);
	const [row] = await query<Row>('SELECT mime_type, has_preview FROM photo WHERE id = ?', [
		asFile.upload.photoId
	]);
	expect(row).toMatchObject({ mime_type: 'application/octet-stream', has_preview: 0 });
});

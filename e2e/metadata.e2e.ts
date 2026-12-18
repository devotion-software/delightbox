import { expect, test, type Page } from '@playwright/test';
import exifr from 'exifr';
import sharp from 'sharp';
import {
	apiToken,
	createAccount,
	expectAccessible,
	query,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { stored, type TestPhoto } from './photos.ts';
import { client, newAlbum, sendTo, type Client } from './upload-api.ts';

/** Tags as exifr reads them (an independent reader). */
const parseTags = async (bytes: Uint8Array): Promise<Record<string, unknown>> =>
	((await exifr.parse(Buffer.from(bytes), true)) as Record<string, unknown> | undefined) ?? {};

// Metadata choices at upload (owner, 17 Dec 2026): each album chooses which kinds of metadata
// are removed in the browser before upload, new albums copying the account's default. The
// server checks only that location is gone. Colour profile and orientation always stay.

test.beforeEach(() => resetRateLimits());

const fileInput = (page: Page) => page.locator('input[type=file]');
const uploads = (page: Page) => page.getByRole('region', { name: 'Uploads' });

const EXIF = {
	IFD0: { Make: 'Nikon', Model: 'Z8', Artist: 'Ann Photo', Copyright: '(c) Ann Photo' },
	IFD2: { DateTimeOriginal: '2026:06:14 13:05:00', LensModel: 'Z 50mm f/1.2' },
	IFD3: {
		GPSLatitudeRef: 'N',
		GPSLatitude: '51/1 30/1 0/1',
		GPSLongitudeRef: 'W',
		GPSLongitude: '0/1 7/1 0/1'
	}
};

/** A photo straight from a camera: full EXIF, a colour profile, turned on its side. */
const cameraPhoto = async (name: string, format: 'jpeg' | 'png' = 'jpeg'): Promise<TestPhoto> => ({
	name,
	mimeType: format === 'jpeg' ? 'image/jpeg' : 'image/png',
	buffer: await sharp({ create: { width: 900, height: 600, channels: 3, background: '#7a6' } })
		.withExif(EXIF)
		.withIccProfile('p3')
		.withMetadata({ orientation: 6 })
		[format]()
		.toBuffer()
});

type Row = { original_key: string; metadata_removed: unknown; taken_at: Date | null };
/** The driver may hand JSON columns back parsed, or as text. */
const kinds = (v: unknown) => (typeof v === 'string' ? (JSON.parse(v) as string[]) : v);
const rows = (albumId: string) =>
	query<Row>(
		'SELECT original_key, metadata_removed, taken_at FROM photo WHERE album_id = ? ORDER BY position',
		[albumId]
	);

test('the account default and each album choose what is removed', async ({ page }) => {
	const { email } = await createAccount('Moss Studio');
	await page.goto('/signin');
	await signInWithCode(page, email);

	await page.getByRole('button', { name: 'Account' }).click();
	await page.getByRole('link', { name: 'Uploads' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Uploads' })).toBeVisible();
	await expect(page.getByLabel('Remove location')).toBeChecked();
	await page.getByLabel('Remove everything').check();
	await expect(page.getByText('New albums: all metadata removed.')).toBeVisible();
	await expectAccessible(page);

	await page.goto('/dashboard');
	await page.getByRole('button', { name: 'Create new album' }).first().click();
	const dialog = page.getByRole('dialog', { name: 'New album' });
	await dialog.getByLabel('Title', { exact: true }).fill('Plain');
	await dialog.getByRole('button', { name: 'Create album' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Plain' })).toBeVisible();
	const albumId = page.url().split('/').pop()!;
	await expect(page.getByText('Metadata: all metadata removed')).toBeVisible();

	const jpeg = await cameraPhoto('DSC_0001.jpg');
	const png = await cameraPhoto('Board.png', 'png');
	await fileInput(page).setInputFiles([jpeg, png]);
	await expect(uploads(page).getByRole('status')).toHaveText(/2 photos uploaded/, {
		timeout: 30_000
	});
	for (const row of await rows(albumId)) {
		const original = (await stored(row.original_key))!;
		const t = await parseTags(original);
		for (const tag of [
			'Make',
			'Model',
			'Artist',
			'Copyright',
			'DateTimeOriginal',
			'LensModel',
			'GPSLatitude'
		])
			expect(t[tag], tag).toBeUndefined();
		const meta = await sharp(original).metadata();
		expect(meta.orientation).toBe(6);
		expect(meta.icc).toBeDefined();
		expect(kinds(row.metadata_removed)).toEqual(expect.arrayContaining(['location', 'camera']));
		expect(row.taken_at).toBeNull();
	}

	// This album keeps everything: the next file goes up exactly as it is.
	await page.getByLabel('Keep everything').check();
	await expect(page.getByText('Files you upload from now on: nothing removed.')).toBeVisible();
	const kept = await cameraPhoto('DSC_0002.jpg');
	await fileInput(page).setInputFiles([kept]);
	await expect(uploads(page).getByRole('status')).toHaveText(/3 photos uploaded/, {
		timeout: 30_000
	});
	const last = (await rows(albumId)).at(-1)!;
	expect(Buffer.from((await stored(last.original_key))!).equals(kept.buffer)).toBe(true);
	expect(kinds(last.metadata_removed)).toEqual([]);
	await expectAccessible(page);
});

/** Starts and sends a file with no preview, as any app may. */
async function sendFile(api: Client, albumId: string, file: TestPhoto) {
	const res = await api.post(`/albums/${albumId}/uploads`, {
		filename: file.name,
		fingerprint: `${file.buffer.length}-${file.name}`,
		originalBytes: file.buffer.length,
		contentType: 'application/octet-stream',
		hasPreview: false,
		previewBytes: 0,
		thumbBytes: 0,
		width: 0,
		height: 0
	});
	expect(res.status()).toBe(201);
	const { upload } = (await res.json()) as {
		upload: { photoId: string; original: { url: string; contentType: string } };
	};
	await sendTo(upload.original.url, file.buffer, upload.original.contentType);
	return api.post(`/albums/${albumId}/uploads/${upload.photoId}/complete`);
}

test('the API: account default, album choice, and the server refusing location in any format it reads', async ({
	request
}) => {
	const api = client(request, await apiToken((await createAccount('Fen Studio')).email));
	const me = async () =>
		(await (await api.get('/me/uploads')).json()) as { metadataRemove: string[] };
	expect(await me()).toEqual({ metadataRemove: ['location'] });
	expect(
		(
			await api.put('/me/uploads', { metadataRemove: ['captions', 'location', 'location'] })
		).status()
	).toBe(400);
	const put = await api.put('/me/uploads', { metadataRemove: ['captions', 'location'] });
	expect(await put.json()).toEqual({ metadataRemove: ['location', 'captions'] });

	const albumId = await newAlbum(api);
	const album = async () =>
		(
			(await (await api.get(`/albums/${albumId}`)).json()) as {
				album: { metadataRemove: string[]; keepLocation: boolean };
			}
		).album;
	expect(await album()).toMatchObject({
		metadataRemove: ['location', 'captions'],
		keepLocation: false
	});

	// A PNG still holding GPS is refused, and its file removed.
	const png = await cameraPhoto('Board.png', 'png');
	const refused = await sendFile(api, albumId, png);
	expect(refused.status()).toBe(422);
	expect(await refused.json()).toMatchObject({ error: 'rejected_file', reason: 'location_data' });
	expect(await rows(albumId)).toEqual([]);

	// The older field still works, and keeps the two in step.
	await api.patch(`/albums/${albumId}`, { keepLocation: true });
	expect(await album()).toMatchObject({ metadataRemove: ['captions'], keepLocation: true });
	expect((await sendFile(api, albumId, png)).status()).toBe(200);

	await api.patch(`/albums/${albumId}`, { metadataRemove: ['dates', 'location'] });
	expect(await album()).toMatchObject({
		metadataRemove: ['location', 'dates'],
		keepLocation: false
	});
	// Other kinds are the photographer's choice: the server checks location only.
	const noGps = {
		name: 'Plain.png',
		mimeType: 'image/png',
		buffer: await sharp({ create: { width: 50, height: 50, channels: 3, background: '#000' } })
			.withExif({ IFD0: { Artist: 'Ann', DateTime: '2026:06:14 13:05:00' } })
			.png()
			.toBuffer()
	};
	expect((await sendFile(api, albumId, noGps)).status()).toBe(200);
});

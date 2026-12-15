import type { Page } from '@playwright/test';
import { createStorage } from '../src/lib/server/storage/create.ts';
import { exifSegment } from '../src/lib/jpeg/test-jpeg.ts';
import { E2E } from './env.ts';

// Test photos and direct access to the e2e bucket, to check what was really stored.

export const storage = createStorage(E2E.storage);

export type TestPhoto = { name: string; mimeType: string; buffer: Buffer };

/**
 * A real JPEG, drawn by the browser, with EXIF (GPS unless `gps: false`) spliced in.
 * `padTo` appends bytes after the image end, which decoders ignore, to make a large file.
 */
export async function makePhoto(
	page: Page,
	name: string,
	options: { width?: number; height?: number; gps?: boolean; padTo?: number; hue?: number } = {}
): Promise<TestPhoto> {
	const { width = 1200, height = 800, gps = true, padTo = 0, hue = 200 } = options;
	const jpeg = await page.evaluate(
		async ({ width, height, hue }) => {
			const canvas = new OffscreenCanvas(width, height);
			const c = canvas.getContext('2d')!;
			const g = c.createLinearGradient(0, 0, width, height);
			g.addColorStop(0, `hsl(${hue} 40% 70%)`);
			g.addColorStop(1, `hsl(${hue + 40} 30% 35%)`);
			c.fillStyle = g;
			c.fillRect(0, 0, width, height);
			c.fillStyle = 'hsl(40 60% 90%)';
			c.beginPath();
			c.arc(width * 0.7, height * 0.3, height * 0.1, 0, Math.PI * 2);
			c.fill();
			const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
			return Array.from(new Uint8Array(await blob.arrayBuffer()));
		},
		{ width, height, hue }
	);
	const exif = exifSegment({ exifGps: gps, width, height });
	const body = Buffer.concat([
		Buffer.from(jpeg.slice(0, 2)),
		Buffer.from(exif),
		Buffer.from(jpeg.slice(2))
	]);
	const buffer =
		padTo > body.length ? Buffer.concat([body, Buffer.alloc(padTo - body.length, 0x5a)]) : body;
	return { name, mimeType: 'image/jpeg', buffer };
}

/** Whole stored file. */
export async function stored(key: string) {
	const info = await storage.describe(key);
	if (!info) return null;
	return storage.readStart(key, info.bytes);
}

/**
 * Adds files through the page's file input with a fixed modified time, as picking the same
 * file from disk again would (Playwright's setInputFiles always uses the current time).
 */
export async function addFilesAsOnDisk(page: Page, photos: TestPhoto[], lastModified: number) {
	await page.locator('input[type=file]').evaluate(
		(input: HTMLInputElement, { files, lastModified }) => {
			const transfer = new DataTransfer();
			for (const f of files) {
				const bytes = Uint8Array.from(atob(f.base64), (c) => c.charCodeAt(0));
				transfer.items.add(new File([bytes], f.name, { type: f.mimeType, lastModified }));
			}
			input.files = transfer.files;
			input.dispatchEvent(new Event('change', { bubbles: true }));
		},
		{
			files: photos.map((p) => ({
				name: p.name,
				mimeType: p.mimeType,
				base64: p.buffer.toString('base64')
			})),
			lastModified
		}
	);
}

import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as browser from '../src/lib/upload/prepare.ts';
import { photo } from '../src/lib/server/data/schema.ts';
import { insertPhoto, testDataLayer } from '../src/lib/server/data/test-fixtures.ts';
import { PREVIEW_EDGE, remakePreviews, THUMB_EDGE } from './remake-previews.js';
import { setupStorage, storageClient } from './storage-setup.js';

// Runs against SeaweedFS and MariaDB from docker-compose.yml.

const env = testDataLayer();
const client = storageClient();
const bucket = process.env.E2E_S3_BUCKET_PHOTOS!;
const backupBucket = process.env.E2E_S3_BUCKET_BACKUP!;
afterAll(async () => {
	client.destroy();
	await env.pool.end();
});

const put = (Bucket: string, Key: string, Body: Uint8Array) =>
	client.send(new PutObjectCommand({ Bucket, Key, Body }));
const exists = (Key: string) =>
	client.send(new HeadObjectCommand({ Bucket: bucket, Key })).then(
		() => true,
		() => false
	);
const read = async (Key: string) =>
	(await client.send(new GetObjectCommand({ Bucket: bucket, Key }))).Body!.transformToByteArray();

let photographerId: string;
let albumId: string;
/** Stored sideways, with an orientation tag that stands it up. */
let sideways: Buffer;

beforeAll(async () => {
	for (const b of [bucket, backupBucket])
		await setupStorage({ client, bucket: b, origins: ['http://localhost:4173'], create: true });
	({ id: photographerId } = await env.data.createPhotographer({ businessName: 'Restored' }));
	albumId = (await env.data.forPhotographer(photographerId).albums.create({ title: 'Restored' }))
		.id;
	sideways = await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#87a' } })
		.jpeg()
		.withMetadata({ orientation: 6 })
		.toBuffer();
});

const add = async (position: number) => {
	const id = await insertPhoto(env.db, photographerId, albumId, null, position);
	const [row] = await env.db.select().from(photo).where(eq(photo.id, id));
	return row;
};
const run = (options: object = {}) => {
	const lines: string[] = [];
	return remakePreviews({
		databaseUrl: process.env.TEST_DATABASE_URL!,
		client,
		bucket,
		backupBucket,
		photographerId,
		log: (l) => lines.push(l),
		...options
	}).then((totals) => ({ ...totals, lines }));
};

describe('scripts/remake-previews.js', () => {
	it('uses the same sizes as uploads', () => {
		expect(PREVIEW_EDGE).toBe(browser.PREVIEW_EDGE);
		expect(THUMB_EDGE).toBe(browser.THUMB_EDGE);
	});

	it('restores originals, fills only the gaps, and queues watermarks', async () => {
		const [backedUp, whole, unreadable, lost] = [
			await add(0),
			await add(1),
			await add(2),
			await add(3)
		];
		await put(backupBucket, backedUp.originalKey, sideways);
		await env.db
			.update(photo)
			.set({
				watermarkVersion: 'v1v1v1v1v1v1',
				watermarkPreviewKey: 'gone',
				watermarkThumbKey: 'gone'
			})
			.where(eq(photo.id, backedUp.id));
		await put(bucket, whole.originalKey, sideways);
		await put(bucket, whole.previewKey, new Uint8Array([1, 2, 3]));
		await put(bucket, unreadable.originalKey, new Uint8Array(100).fill(7));

		// A check changes nothing.
		expect(await run({ check: true, restore: true })).toMatchObject({ photos: 4, restored: 1 });
		expect(await exists(backedUp.originalKey)).toBe(false);
		expect(await exists(whole.thumbKey)).toBe(false);

		// Without --restore a missing original is only reported.
		const first = await run();
		expect(first).toMatchObject({ restored: 0, remade: 1, problems: 3 });
		expect(first.lines.join('\n')).toContain(`CANNOT REMAKE  ${unreadable.id}`);
		expect(first.lines.join('\n')).toContain(`${lost.id} ${lost.filename}: not in the backup`);

		const second = await run({ restore: true });
		expect(second).toMatchObject({ restored: 1, remade: 1, watermarks: 1, problems: 2 });
		const preview = await sharp(await read(backedUp.previewKey)).metadata();
		expect([preview.width, preview.height]).toEqual([1707, 2560]); // upright
		expect(preview.orientation).toBeUndefined();
		const thumb = await sharp(await read(backedUp.thumbKey)).metadata();
		expect(thumb.height).toBe(800);
		const [after] = await env.db.select().from(photo).where(eq(photo.id, backedUp.id));
		expect(after.watermarkVersion).toBeNull();

		// The preview that was there is untouched.
		expect([...(await read(whole.previewKey))]).toEqual([1, 2, 3]);
		expect(await exists(whole.thumbKey)).toBe(true);
	});

	it('stops when storage cannot be reached, rather than call everything missing', async () => {
		await expect(
			remakePreviews({
				databaseUrl: process.env.TEST_DATABASE_URL!,
				client: storageClient({ ...process.env, S3_SECRET_ACCESS_KEY: 'wrong' }),
				bucket,
				photographerId
			})
		).rejects.toThrow();
	});
});

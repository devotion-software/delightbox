// Runs against SeaweedFS from docker-compose.yml (the local stand-in for R2), in the
// e2e buckets, alongside the database tests (`npm run db:up` starts both).
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newId } from '../ids.ts';
import { setupStorage, storageClient } from '../../../../scripts/storage-setup.js';
import { createStorage } from './create.ts';

const env = process.env;
const storage = createStorage({
	endpoint: env.S3_ENDPOINT!,
	region: env.S3_REGION ?? 'auto',
	accessKeyId: env.S3_ACCESS_KEY_ID!,
	secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
	bucket: env.E2E_S3_BUCKET_PHOTOS!,
	backupBucket: env.E2E_S3_BUCKET_BACKUP!
});

beforeAll(async () => {
	const client = storageClient(env);
	for (const bucket of [env.E2E_S3_BUCKET_PHOTOS!, env.E2E_S3_BUCKET_BACKUP!]) {
		await setupStorage({ client, bucket, origins: ['http://localhost:4173'], create: true });
	}
	client.destroy();
});
afterAll(() => storage.close());

const put = async (url: string, body: Uint8Array<ArrayBuffer>) => {
	const res = await fetch(url, { method: 'PUT', body, headers: { 'content-type': 'image/jpeg' } });
	expect(res.status).toBe(200);
	return res.headers.get('etag')!;
};

describe('storage (SeaweedFS)', () => {
	it('a download link saves the file under the name it was given', async () => {
		const key = `test/${newId()}/original`;
		await put(await storage.uploadLink(key, 'image/jpeg'), new Uint8Array(1000).fill(3));
		const disposition = `attachment; filename="Zoe.jpg"; filename*=UTF-8''Zo%C3%AB.jpg`;
		const res = await fetch(await storage.downloadLink(key, disposition));
		expect(res.status).toBe(200);
		expect(res.headers.get('content-disposition')).toBe(disposition);
		expect((await res.arrayBuffer()).byteLength).toBe(1000);
		await storage.remove([key]);
	});

	it('copies a file to the backup bucket, then deletes it from both', async () => {
		const key = `test/${newId()}/original.jpg`;
		await put(await storage.uploadLink(key, 'image/jpeg'), new Uint8Array(70_000).fill(7));

		expect(await storage.backUp(key)).toBe(70_000);
		expect(await storage.describeBackup(key)).toMatchObject({ bytes: 70_000 });

		await storage.remove([key, `test/${newId()}/never-existed.jpg`]);
		expect(await storage.describe(key)).toBeNull();
		expect(await storage.describeBackup(key)).toBeNull();
	});

	it('copies a file larger than the part size to the backup bucket in parts, unchanged', async () => {
		const MiB = 1024 * 1024;
		const inParts = createStorage({
			endpoint: env.S3_ENDPOINT!,
			region: env.S3_REGION ?? 'auto',
			accessKeyId: env.S3_ACCESS_KEY_ID!,
			secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
			bucket: env.E2E_S3_BUCKET_PHOTOS!,
			backupBucket: env.E2E_S3_BUCKET_BACKUP!,
			copyPartBytes: 5 * MiB
		});
		const key = `test/${newId()}/original.nef`;
		const bytes = new Uint8Array(12 * MiB).map((_, i) => (i * 31) % 251);
		await put(await storage.uploadLink(key, 'image/jpeg'), bytes);

		expect(await inParts.backUp(key)).toBe(12 * MiB);
		const backup = storageClient(env);
		const res = await backup.send(
			new GetObjectCommand({ Bucket: env.E2E_S3_BUCKET_BACKUP!, Key: key })
		);
		const copied = await res.Body!.transformToByteArray();
		backup.destroy();
		expect(Buffer.compare(Buffer.from(copied), Buffer.from(bytes))).toBe(0);

		await storage.remove([key]);
		inParts.close();
	});

	it('cancels an unfinished multipart upload, and cancelling twice is fine', async () => {
		const key = `test/${newId()}/original.jpg`;
		const uploadId = await storage.startMultipart(key, 'image/jpeg');
		await put(await storage.partLink(key, uploadId, 1), new Uint8Array(5 * 1024 * 1024));
		expect(await storage.listParts(key, uploadId)).toHaveLength(1);

		await storage.abortMultipart(key, uploadId);
		expect(await storage.listParts(key, uploadId)).toBeNull();
		await storage.abortMultipart(key, uploadId);
	});
});

import { S3Client } from '@aws-sdk/client-s3';
import { setupStorage } from '../scripts/storage-setup.js';
import { resetDatabase } from '../src/test/reset-database.ts';
import { E2E } from './env.ts';

// Before the browser tests: a fresh, migrated delightbox_e2e. Never the dev database.
export default async function setup() {
	await resetDatabase(E2E.databaseUrl, '_e2e', E2E.adminUrl);
	const { endpoint, region, accessKeyId, secretAccessKey, bucket, backupBucket } = E2E.storage;
	const client = new S3Client({
		endpoint,
		region,
		credentials: { accessKeyId, secretAccessKey },
		forcePathStyle: true
	});
	await setupStorage({ client, bucket, origins: [E2E.origin], create: true });
	await setupStorage({ client, bucket: backupBucket, origins: [E2E.origin], create: true });
	client.destroy();
}

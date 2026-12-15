// Prepares the photo bucket for browser uploads: CORS (PUT from the app's own address, ETag
// readable so multipart uploads can finish) and a 1-day expiry for unfinished multipart uploads.
// Run once per bucket, and again if ORIGIN changes:
//   npm run storage:setup                     (uses .env: S3_*, ORIGIN)
//   npm run storage:setup -- --origin https://a --origin https://b --create
// --create makes the bucket if it is missing (local SeaweedFS only; make R2 buckets in Cloudflare).
import {
	CreateBucketCommand,
	HeadBucketCommand,
	PutBucketCorsCommand,
	PutBucketLifecycleConfigurationCommand,
	S3Client
} from '@aws-sdk/client-s3';
import { parseArgs } from 'node:util';

export function storageClient(env = process.env) {
	return new S3Client({
		endpoint: env.S3_ENDPOINT,
		region: env.S3_REGION || 'auto',
		credentials: {
			accessKeyId: env.S3_ACCESS_KEY_ID ?? '',
			secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? ''
		},
		forcePathStyle: true,
		requestChecksumCalculation: 'WHEN_REQUIRED',
		responseChecksumValidation: 'WHEN_REQUIRED'
	});
}

/** @param {{ client: S3Client; bucket: string; origins: string[]; create?: boolean }} options */
export async function setupStorage({ client, bucket, origins, create = false }) {
	if (create) {
		try {
			await client.send(new HeadBucketCommand({ Bucket: bucket }));
		} catch {
			await client.send(new CreateBucketCommand({ Bucket: bucket }));
		}
	}
	await client.send(
		new PutBucketCorsCommand({
			Bucket: bucket,
			CORSConfiguration: {
				CORSRules: [
					{
						AllowedOrigins: origins,
						AllowedMethods: ['PUT', 'GET', 'HEAD'],
						AllowedHeaders: ['content-type'],
						ExposeHeaders: ['ETag'],
						MaxAgeSeconds: 3600
					}
				]
			}
		})
	);
	try {
		await client.send(
			new PutBucketLifecycleConfigurationCommand({
				Bucket: bucket,
				LifecycleConfiguration: {
					Rules: [
						{
							ID: 'abort-unfinished-uploads',
							Status: 'Enabled',
							Filter: { Prefix: '' },
							AbortIncompleteMultipartUpload: { DaysAfterInitiation: 1 }
						}
					]
				}
			})
		);
	} catch (error) {
		// SeaweedFS does not support lifecycle rules; the app's own clean-up (step 8b) covers it.
		if (!create) throw error;
	}
}

if (import.meta.url === `file://${process.argv[1]}`) {
	const { values } = parseArgs({
		options: {
			origin: { type: 'string', multiple: true },
			bucket: { type: 'string' },
			create: { type: 'boolean', default: false }
		}
	});
	const origins = values.origin ?? (process.env.ORIGIN ? [process.env.ORIGIN] : []);
	const bucket = values.bucket ?? process.env.S3_BUCKET_PHOTOS;
	if (!bucket || origins.length === 0) {
		console.error('Set S3_BUCKET_PHOTOS and ORIGIN (or pass --bucket and --origin).');
		process.exit(1);
	}
	const client = storageClient();
	await setupStorage({ client, bucket, origins, create: values.create });
	console.log(`CORS set on ${bucket} for ${origins.join(', ')}`);
	// Locally (SeaweedFS) also create the backup bucket; the app deletes from it too. It needs no
	// CORS: browsers never reach it. On R2 it is created by hand (docs/DEPLOY.md).
	const backup = process.env.S3_BUCKET_BACKUP;
	if (values.create && !values.bucket && backup) {
		try {
			await client.send(new HeadBucketCommand({ Bucket: backup }));
		} catch {
			await client.send(new CreateBucketCommand({ Bucket: backup }));
			console.log(`Created ${backup}`);
		}
	}
	client.destroy();
}

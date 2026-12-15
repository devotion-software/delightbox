import {
	S3_ACCESS_KEY_ID,
	S3_BUCKET_BACKUP,
	S3_BUCKET_PHOTOS,
	S3_ENDPOINT,
	S3_REGION,
	S3_SECRET_ACCESS_KEY
} from '$app/env/private';
import { createStorage } from './create.ts';

export const storage = createStorage({
	endpoint: S3_ENDPOINT,
	region: S3_REGION,
	accessKeyId: S3_ACCESS_KEY_ID,
	secretAccessKey: S3_SECRET_ACCESS_KEY,
	bucket: S3_BUCKET_PHOTOS,
	backupBucket: S3_BUCKET_BACKUP
});
export { UPLOAD_LINK_SECONDS, VIEW_LINK_SECONDS, viewLinkWindow } from './create.ts';

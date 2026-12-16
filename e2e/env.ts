import { config } from 'dotenv';

config({ quiet: true });

const required = (name: string) => {
	const value = process.env[name];
	if (!value) throw new Error(`${name} is not set (copy .env.example to .env)`);
	return value;
};

export const E2E = {
	databaseUrl: required('E2E_DATABASE_URL'),
	adminUrl: process.env.E2E_DATABASE_ADMIN_URL,
	mailpitUrl: process.env.MAILPIT_URL ?? 'http://localhost:8030',
	origin: 'http://localhost:4173',
	adminEmail: 'admin@e2e.delightbox.test',
	storage: {
		endpoint: required('S3_ENDPOINT'),
		region: process.env.S3_REGION || 'auto',
		accessKeyId: required('S3_ACCESS_KEY_ID'),
		secretAccessKey: required('S3_SECRET_ACCESS_KEY'),
		bucket: required('E2E_S3_BUCKET_PHOTOS'),
		backupBucket: required('E2E_S3_BUCKET_BACKUP')
	}
};

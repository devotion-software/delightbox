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
	/** A made-up token for the status endpoint's details (browser tests only). */
	monitorToken: 'e2e-monitor-token-0123456789abcdef0123456789',
	commit: 'e2e1234',
	storage: {
		endpoint: required('S3_ENDPOINT'),
		region: process.env.S3_REGION || 'auto',
		accessKeyId: required('S3_ACCESS_KEY_ID'),
		secretAccessKey: required('S3_SECRET_ACCESS_KEY'),
		bucket: required('E2E_S3_BUCKET_PHOTOS'),
		backupBucket: required('E2E_S3_BUCKET_BACKUP')
	}
};

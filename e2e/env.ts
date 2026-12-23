import { config } from 'dotenv';

config({ quiet: true });

const required = (name: string) => {
	const value = process.env[name];
	if (!value) throw new Error(`${name} is not set (copy .env.example to .env)`);
	return value;
};

/** Set E2E_PORT when another project's browser tests are using the usual port. */
const port = Number(process.env.E2E_PORT || 4173);

export const E2E = {
	port,
	databaseUrl: required('E2E_DATABASE_URL'),
	adminUrl: process.env.E2E_DATABASE_ADMIN_URL,
	mailpitUrl: process.env.MAILPIT_URL ?? 'http://localhost:8030',
	origin: `http://localhost:${port}`,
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

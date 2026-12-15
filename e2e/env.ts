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
	origin: 'http://localhost:4173'
};

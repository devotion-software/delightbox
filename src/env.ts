import { defineEnvVars } from '@sveltejs/kit/env';
import { z } from 'zod';

// Only variables the app reads today are declared here. Each later step adds its own
// (R2, Resend, auth, Stripe); `.env.example` lists them all in advance.
export const variables = defineEnvVars({
	DATABASE_URL: {
		description: 'MariaDB connection string, e.g. mysql://user:pass@host:3306/gallery',
		schema: z.string().regex(/^mysql:\/\//, 'DATABASE_URL must start with mysql://')
	}
});

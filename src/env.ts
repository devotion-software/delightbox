import { defineEnvVars } from '@sveltejs/kit/env';
import { z } from 'zod';

// Only variables the app reads today are declared here. Each later step adds its own
// (R2, Resend, auth, Stripe); `.env.example` lists them all in advance.
function nonNegativeInt(value: string | undefined, fallback: number): number {
	if (value === undefined || value === '') return fallback;
	const n = Number(value);
	if (!Number.isInteger(n) || n < 0)
		throw new Error(`Expected a whole number of 0 or more, got "${value}"`);
	return n;
}

export const variables = defineEnvVars({
	DATABASE_URL: {
		description: 'MariaDB connection string, e.g. mysql://user:pass@host:3306/gallery',
		schema: z.string().regex(/^mysql:\/\//, 'DATABASE_URL must start with mysql://')
	},

	// --- Email (step 5). With neither key nor Mailpit, emails queue but are not sent. ---
	RESEND_API_KEY: {
		description: 'Resend API key. Takes priority over MAILPIT_URL.',
		schema: (v) => v || undefined
	},
	MAILPIT_URL: {
		description: 'Development only: Mailpit web address, e.g. http://localhost:8030',
		schema: z.url().optional()
	},
	EMAIL_FROM: {
		description: 'Sender, e.g. "Gallery <hello@example.com>". Must be a domain verified in Resend.',
		schema: (v) => v || 'Gallery <hello@localhost>'
	},
	EMAIL_DAILY_LIMIT: {
		description: "Resend's daily limit (free plan 100). 0 = no daily limit.",
		schema: (v) => nonNegativeInt(v, 100)
	},
	EMAIL_MONTHLY_LIMIT: {
		description: "Resend's monthly limit (free plan 3000). 0 = no limit.",
		schema: (v) => nonNegativeInt(v, 3000)
	},

	DEBUG_CLIENT_IP: {
		description: 'Set to 1 to enable GET /api/v1/debug/client-ip (deploy check). Leave off.',
		schema: (v) => v === '1'
	}
});

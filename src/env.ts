import { defineEnvVars } from '@sveltejs/kit/env';
import { z } from 'zod';

// Only variables the app reads today are declared here. Each later step adds its own
// (R2, Stripe); `.env.example` lists them all in advance.
function nonNegativeInt(value: string | undefined, fallback: number): number {
	if (value === undefined || value === '') return fallback;
	const n = Number(value);
	if (!Number.isInteger(n) || n < 0)
		throw new Error(`Expected a whole number of 0 or more, got "${value}"`);
	return n;
}

export const variables = defineEnvVars({
	DATABASE_URL: {
		description: 'MariaDB connection string, e.g. mysql://user:pass@host:3306/delightbox',
		schema: z.string().regex(/^mysql:\/\//, 'DATABASE_URL must start with mysql://')
	},

	// --- Sign-in (step 6) ---
	ORIGIN: {
		description:
			'The public address, https://delightbox.app in production (no trailing slash). Also read by adapter-node.',
		schema: z.url().regex(/^https?:\/\/[^/]+$/, 'ORIGIN must be scheme://host[:port], no path')
	},
	BETTER_AUTH_SECRET: {
		description:
			'Signs sessions. 32+ random characters: openssl rand -base64 32. Changing it signs everyone out.',
		schema: z.string().min(32, 'BETTER_AUTH_SECRET must be at least 32 characters')
	},
	APP_NAME: {
		description: 'Product name, shown in emails and by passkey prompts.',
		schema: (v) => v || 'Delightbox'
	},
	ADDRESS_HEADER: {
		description:
			"Header with the visitor's IP behind the proxy (see docs/DEPLOY.md). Also read by adapter-node.",
		schema: (v) => v || undefined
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
		description:
			'Sender, e.g. "Delightbox <hello@delightbox.app>". Must be a domain verified in Resend.',
		schema: (v) => v || 'Delightbox <hello@localhost>'
	},
	EMAIL_DAILY_LIMIT: {
		description: "Resend's daily limit (free plan 100). 0 = no daily limit.",
		schema: (v) => nonNegativeInt(v, 100)
	},
	EMAIL_MONTHLY_LIMIT: {
		description: "Resend's monthly limit (free plan 3000). 0 = no limit.",
		schema: (v) => nonNegativeInt(v, 3000)
	},

	// --- Photo storage: Cloudflare R2, or SeaweedFS locally (step 8) ---
	S3_ENDPOINT: {
		description: 'S3 API address. R2: https://<account id>.r2.cloudflarestorage.com',
		schema: z.url()
	},
	S3_REGION: {
		description: 'R2: auto',
		schema: (v) => v || 'auto'
	},
	S3_ACCESS_KEY_ID: {
		description: 'R2 API token access key, with read and write on the photo bucket.',
		schema: z.string().min(1)
	},
	S3_SECRET_ACCESS_KEY: {
		description: 'R2 API token secret.',
		schema: z.string().min(1)
	},
	S3_BUCKET_PHOTOS: {
		description: 'Private bucket for originals, previews and thumbnails.',
		schema: z.string().min(1)
	},
	S3_BUCKET_BACKUP: {
		description: 'Private bucket for the nightly copy of originals (same credentials).',
		schema: z.string().min(1)
	},

	// --- Downloads (step 17) ---
	DOWNLOADS_VIA_APP: {
		description:
			"Set to 1 to send photo downloads through the app instead of a storage link (if R2 ignores the file name on links). Uses the server's bandwidth.",
		schema: (v) => v === '1'
	},

	// --- Stripe billing (step 22) ---
	BILLING_ENABLED: {
		description:
			'Set to 1 to save cards and send monthly invoices through Stripe. Off: usage is shown, nothing is charged.',
		schema: (v) => v === '1'
	},
	STRIPE_SECRET_KEY: {
		description:
			'Stripe secret key (sk_test_... locally, sk_live_... in production). Needed when BILLING_ENABLED=1.',
		schema: (v) => v || undefined
	},
	STRIPE_WEBHOOK_SECRET: {
		description:
			"The webhook endpoint's signing secret (whsec_...), from Stripe or `stripe listen`. Needed when BILLING_ENABLED=1.",
		schema: (v) => v || undefined
	},

	// --- Selling: photographers' own Stripe accounts (step 26) ---
	CONNECT_ENABLED: {
		description:
			'Set to 1 to let photographers connect their own Stripe account and take payment online. Needs STRIPE_SECRET_KEY and STRIPE_ACCOUNT_EVENTS_SECRET. Off: photographers can still sell with online payment off.',
		schema: (v) => v === '1'
	},
	STRIPE_ACCOUNT_EVENTS_SECRET: {
		description:
			"Signing secret (whsec_...) of the event destination for photographers' Stripe accounts (v2 account events, sent to {ORIGIN}/api/stripe/account-events). Needed when CONNECT_ENABLED=1.",
		schema: (v) => v || undefined
	},

	STRIPE_CONNECT_WEBHOOK_SECRET: {
		description:
			"Signing secret (whsec_...) of the webhook for payments on photographers' Stripe accounts (Connected accounts, sent to {ORIGIN}/api/stripe/connect-webhook). Needed when CONNECT_ENABLED=1.",
		schema: (v) => v || undefined
	},

	// --- Platform admin (step 24) ---
	ADMIN_EMAILS: {
		description:
			'Comma-separated sign-in emails of platform admins, who may open /admin. Each must be able to sign in (a photographer account made with an invite).',
		schema: (v) =>
			(v ?? '')
				.split(',')
				.map((e) => e.trim().toLowerCase())
				.filter(Boolean)
	},

	// --- Error reporting (Sentry). Public: the browser needs them too, read at start-up so one
	// image works anywhere. A DSN is not a secret. ---
	SENTRY_DSN: {
		public: true,
		description: 'Sentry DSN. Errors and traces are only sent when this is set.',
		schema: (v) => v || undefined
	},
	SENTRY_ENVIRONMENT: {
		public: true,
		description: 'Sentry environment name. Defaults to production (development in dev).',
		schema: (v) => v || undefined
	},
	SENTRY_TRACES_SAMPLE_RATE: {
		public: true,
		description: 'Share of requests and page loads traced, 0–1. Defaults to 0.1.',
		schema: (v) => v || undefined
	},

	// --- Status endpoint (@devotion/monitor) ---
	MONITOR_TOKEN: {
		description:
			'Unlocks the details at /api/v1/health for the devotion.software admin monitor: openssl rand -hex 32. Empty: only { ok, status } is shown.',
		schema: (v) => {
			if (!v) return undefined;
			if (v.length < 32) throw new Error('MONITOR_TOKEN must be at least 32 characters');
			return v;
		}
	},
	SOURCE_COMMIT: {
		description:
			'The git commit of this build, shown by the admin monitor. Set by Coolify with "Include Source Commit in Build".',
		schema: (v) => v || undefined
	},

	DEBUG_CLIENT_IP: {
		description: 'Set to 1 to enable GET /api/v1/debug/client-ip (deploy check). Leave off.',
		schema: (v) => v === '1'
	}
});

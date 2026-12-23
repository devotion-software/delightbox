import type { Rule } from './data/rate-limit.ts';

// Every rate limit in the app (CLAUDE.md rule 4: rate-limit every guess and code request).
// Values are normalised before hashing: emails lower-cased and trimmed.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export const LIMITS = {
	/** Photographer asks for a sign-in code. The 1-a-minute rule backs the resend countdown. */
	signinCodeRequest: [
		{ dimension: 'emailMinute', limit: 1, windowMs: MINUTE },
		{ dimension: 'email', limit: 5, windowMs: HOUR },
		{ dimension: 'ip', limit: 20, windowMs: HOUR }
	],
	/** Photographer types a sign-in code. Better Auth also allows only 3 tries per code. */
	signinCodeGuess: [{ dimension: 'ip', limit: 30, windowMs: 15 * MINUTE }],
	/** Someone types an invite code to sign up. */
	signupInviteGuess: [
		{ dimension: 'email', limit: 5, windowMs: HOUR },
		{ dimension: 'ip', limit: 10, windowMs: HOUR }
	],
	/** Every other sign-in request (passkeys, session lists, sign-out); not session checks. */
	authOther: [{ dimension: 'ip', limit: 100, windowMs: 10 * MINUTE }],
	/**
	 * Client guesses an album PIN, password or emailed code. The per-album rule stops guessing
	 * spread over many IPs; while it is closed, an IP's first try still gets through, so a flood
	 * of wrong guesses cannot lock out real clients (and guessing then needs a new IP per try).
	 */
	albumSecretGuess: [
		{ dimension: 'albumIp', limit: 10, windowMs: 15 * MINUTE },
		{ dimension: 'album', limit: 50, windowMs: HOUR, newcomersExempt: 'albumIp' }
	],
	/** Client loads a gallery page or a page of its photos. Generous: stops scraping, not browsing. */
	galleryView: [{ dimension: 'ip', limit: 600, windowMs: 10 * MINUTE }],
	/** Someone opens a gallery address that does not exist: a guess at an album key. */
	galleryKeyGuess: [{ dimension: 'ip', limit: 30, windowMs: 10 * MINUTE }],
	/** Client adds or removes a favourite, or renames their list. */
	favouriteChange: [{ dimension: 'ip', limit: 300, windowMs: 10 * MINUTE }],
	/** Client starts a favourites list under a name (each shows on the photographer's page). */
	favouriteListStart: [{ dimension: 'ip', limit: 10, windowMs: HOUR }],
	/** Client downloads one original (step 17). Generous for a whole wedding, one by one. */
	photoDownload: [{ dimension: 'ip', limit: 300, windowMs: HOUR }],
	/**
	 * Client asks for an album zip, or resumes one (step 18). Zips at once are limited too, in
	 * memory (album-zips.ts).
	 */
	zipDownload: [{ dimension: 'ip', limit: 30, windowMs: HOUR }],
	/** Client places an order (step 28): each sends emails or opens a Stripe page. */
	orderPlace: [{ dimension: 'ip', limit: 20, windowMs: HOUR }],
	/** Someone opens an order page or its downloads. Generous: stops scraping, not buying. */
	orderView: [{ dimension: 'ip', limit: 600, windowMs: 10 * MINUTE }],
	/** Photographer emails a buyer a new order link (step 29). */
	orderLinkSend: [{ dimension: 'account', limit: 20, windowMs: HOUR }],
	/** Photographer downloads an order's print files (step 34): each crops full-size originals. */
	printFiles: [{ dimension: 'account', limit: 30, windowMs: HOUR }],
	/** Someone opens an order link that does not exist: a guess at an order token. */
	orderTokenGuess: [{ dimension: 'ip', limit: 30, windowMs: 10 * MINUTE }],
	/** Photographer opens Stripe's sign-up pages for selling (step 26). */
	sellerConnect: [{ dimension: 'account', limit: 20, windowMs: HOUR }],
	/** Photographer asks for a code to delete their account (step 25). */
	deletionCodeRequest: [
		{ dimension: 'accountMinute', limit: 1, windowMs: MINUTE },
		{ dimension: 'account', limit: 5, windowMs: HOUR }
	],
	/** Photographer types that code. Each code also allows only 3 tries. */
	deletionCodeGuess: [{ dimension: 'account', limit: 10, windowMs: HOUR }],
	/** Visitor reports a gallery (step 24): each emails the admins. */
	contentReport: [{ dimension: 'ip', limit: 5, windowMs: HOUR }],
	/** Photographer opens Stripe Checkout to add a card (step 22): each makes a Stripe session. */
	cardSetup: [{ dimension: 'photographer', limit: 20, windowMs: HOUR }],
	/** A wrong API key (22 Dec 2026). */
	apiKeyGuess: [{ dimension: 'ip', limit: 30, windowMs: 10 * MINUTE }],
	/** Requests with one API key: a website building its pages, not a scraper. */
	apiKeyUse: [{ dimension: 'key', limit: 1200, windowMs: 10 * MINUTE }],
	/** Photographer downloads their own files or data (22 Dec 2026); resuming counts too. */
	accountExport: [{ dimension: 'account', limit: 60, windowMs: HOUR }],
	/** Photographer draws a watermark sample (step 19): each is an image made on the server. */
	watermarkSample: [{ dimension: 'photographer', limit: 300, windowMs: 10 * MINUTE }],
	/** Invited client asks for an emailed code. */
	inviteCodeRequest: [
		{ dimension: 'email', limit: 5, windowMs: HOUR },
		{ dimension: 'ip', limit: 20, windowMs: HOUR }
	]
} as const satisfies Record<string, readonly Rule[]>;

export type LimitName = keyof typeof LIMITS;
export type LimitValues<N extends LimitName> = Record<
	(typeof LIMITS)[N][number]['dimension'],
	string
>;

export const normaliseEmail = (email: string) => email.trim().toLowerCase();

export type LimitOutcome = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/** A 429 with Retry-After, for API routes. Pages show their own message instead. */
export function tooManyRequests(outcome: { retryAfterSeconds: number }) {
	return Response.json(
		{ error: 'too_many_requests', retryAfterSeconds: outcome.retryAfterSeconds },
		{ status: 429, headers: { 'retry-after': String(outcome.retryAfterSeconds) } }
	);
}

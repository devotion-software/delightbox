import AxeBuilder from '@axe-core/playwright';
import {
	expect,
	request as playwrightRequest,
	type BrowserContext,
	type Page
} from '@playwright/test';
import mysql from 'mysql2/promise';
import { createInvite } from '../scripts/invite.js';
import { E2E } from './env.ts';

let counter = 0;
/** Parts of the suite run side by side share one Mailpit, so addresses must differ between them. */
const part = Math.random().toString(36).slice(2, 7);
export const uniqueEmail = (label = 'e2e') =>
	`${label}-${Date.now().toString(36)}${part}-${++counter}@example.com`;

export async function query<T = unknown>(sql: string, params: unknown[] = []): Promise<T[]> {
	const connection = await mysql.createConnection({ uri: E2E.databaseUrl, timezone: 'Z' });
	try {
		const [rows] = await connection.query(sql, params);
		return Array.isArray(rows) ? (rows as T[]) : [];
	} finally {
		await connection.end();
	}
}

export type PhotoRow = {
	id: string;
	filename: string;
	upload_status: 'pending' | 'ready';
	original_key: string;
	preview_key: string;
	thumb_key: string;
};

/** Photo rows of an album, straight from the database (to find storage keys). */
export const photoRows = (albumId: string) =>
	query<PhotoRow>(
		'SELECT id, filename, upload_status, original_key, preview_key, thumb_key FROM photo WHERE album_id = ? ORDER BY position',
		[albumId]
	);

/** Rate limits are tested in the database tests; here they would only make tests wait. */
export const resetRateLimits = async () => {
	await query('DELETE FROM rate_limit');
};

export const invite = () => createInvite(E2E.databaseUrl, { uses: 1, days: 1 });

const id = () =>
	Array.from(crypto.getRandomValues(new Uint8Array(25)), (b) => (b % 36).toString(36)).join('');

/** An existing account, made directly in the database (sign-up has its own test). */
export async function createAccount(businessName = 'Harbour Light Studio') {
	const email = uniqueEmail('account');
	const userId = id();
	const now = new Date();
	await query(
		'INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
		[userId, '', email, now, now]
	);
	await query(
		'INSERT INTO photographer (id, user_id, slug, business_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
		[id(), userId, `studio-${id().slice(0, 10)}`, businessName, now, now]
	);
	return { email, businessName };
}

/** The platform admin's account (ADMIN_EMAILS in playwright.config.ts), made once. */
export async function adminAccount() {
	const email = E2E.adminEmail;
	const [existing] = await query<{ id: string }>('SELECT id FROM user WHERE email = ?', [email]);
	if (!existing) {
		const userId = id();
		const now = new Date();
		await query(
			'INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)',
			[userId, '', email, now, now]
		);
		await query(
			'INSERT INTO photographer (id, user_id, slug, business_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
			[id(), userId, `studio-${id().slice(0, 10)}`, 'Delightbox admin', now, now]
		);
	}
	return { email };
}

/** Emails already read: a second code asked for within a second must not find the first. */
const readEmails = new Set<string>();

/** The newest sign-in code emailed to this address, read from Mailpit. Each is read once. */
export async function emailedCode(email: string, after = 0): Promise<string> {
	let code: string | undefined;
	let id = '';
	await expect
		.poll(
			async () => {
				const res = await fetch(
					`${E2E.mailpitUrl}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`
				);
				const body = (await res.json()) as {
					messages: { ID: string; Subject: string; Created: string }[];
				};
				const fresh = body.messages.filter(
					(m) => Date.parse(m.Created) >= after && !readEmails.has(m.ID)
				);
				id = fresh[0]?.ID ?? '';
				code = fresh[0]?.Subject.match(/^(\d{6}) /)?.[1];
				return code;
			},
			{ message: `code email to ${email}`, timeout: 15_000 }
		)
		.toBeTruthy();
	readEmails.add(id);
	return code!;
}

/** Signs in with an emailed code and declines the passkey offer. Ends on `expectedPath`. */
/** Sets the photographer's theme as the Appearance page does (the /theme form), then reloads. */
export async function setTheme(page: Page, theme: 'light' | 'dark' | 'system') {
	const res = await page.request.post('/theme', {
		form: { theme, back: '/dashboard' },
		// As a browser's form post: SvelteKit answers */* with JSON instead of the redirect.
		headers: { origin: new URL(page.url()).origin, accept: 'text/html' },
		maxRedirects: 0
	});
	expect(res.status()).toBe(303);
	await page.reload();
}

export async function signInWithCode(page: Page, email: string, expectedPath = '/dashboard') {
	await resetRateLimits();
	if (!page.url().includes('/signin')) await page.goto('/signin');
	const sentAfter = Date.now() - 1000;
	await page.getByLabel('Email').fill(email);
	await page.getByRole('button', { name: 'Email me a code' }).click();
	await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
	await page.getByLabel('Code').fill(await emailedCode(email, sentAfter));
	await page.waitForURL(/\/welcome\/passkey/);
	await page.getByRole('button', { name: 'Not now' }).click();
	await page.waitForURL((url) => url.pathname === expectedPath);
}

/** Chromium's virtual authenticator: behaves like a phone or laptop with a fingerprint reader. */
export async function addVirtualAuthenticator(context: BrowserContext, page: Page) {
	const cdp = await context.newCDPSession(page);
	await cdp.send('WebAuthn.enable');
	await cdp.send('WebAuthn.addVirtualAuthenticator', {
		options: {
			protocol: 'ctap2',
			transport: 'internal',
			hasResidentKey: true,
			hasUserVerification: true,
			isUserVerified: true,
			automaticPresenceSimulation: true
		}
	});
	return cdp;
}

/**
 * A bearer token for an account, signing in through the API as a native app would. Uses its own
 * request context so no session cookie leaks into the test's requests.
 */
export async function apiToken(email: string): Promise<string> {
	await resetRateLimits();
	const request = await playwrightRequest.newContext({ baseURL: E2E.origin });
	const sentAfter = Date.now() - 1000;
	const headers = { origin: E2E.origin };
	const sent = await request.post('/api/v1/auth/email-otp/send-verification-otp', {
		headers,
		data: { email, type: 'sign-in' }
	});
	expect(sent.status()).toBe(200);
	const otp = await emailedCode(email, sentAfter);
	const res = await request.post('/api/v1/auth/sign-in/email-otp', {
		headers,
		data: { email, otp }
	});
	expect(res.status()).toBe(200);
	const token = res.headers()['set-auth-token'];
	expect(token).toBeTruthy();
	await request.dispose();
	return token;
}

export async function expectAccessible(page: Page) {
	const results = await new AxeBuilder({ page }).analyze();
	expect(
		results.violations.map(
			(v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`
		)
	).toEqual([]);
}

export async function expectNoSideways(page: Page) {
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(overflow).toBeLessThanOrEqual(0);
}

/**
 * Controls smaller than 24 × 24 pixels (WCAG 2.2 AA target size). Links in running text are
 * exempt, as are visually hidden inputs clicked through their label.
 */
export async function smallTargets(page: Page) {
	return page.evaluate(() => {
		const targets = document.querySelectorAll<HTMLElement>(
			'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab]'
		);
		const small: string[] = [];
		for (const el of targets) {
			const style = getComputedStyle(el);
			if (style.visibility === 'hidden' || style.display === 'none') continue;
			const r = el.getBoundingClientRect();
			if (r.width === 0 && r.height === 0) continue;
			// Visually hidden controls (radio and file inputs) are clicked through their label.
			if (style.opacity === '0' || (r.width <= 1 && r.height <= 1)) continue;
			if (el.tagName === 'A' && el.closest('p, li > p, .prose')) continue;
			if (r.width < 24 || r.height < 24)
				small.push(
					`${el.tagName.toLowerCase()} "${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}" ${Math.round(r.width)}×${Math.round(r.height)}`
				);
		}
		return small;
	});
}

/** A page on a phone: no sideways scrolling, no accessibility failures, no small targets. */
export async function checkOnPhone(page: Page, screenshot: string) {
	await expectNoSideways(page);
	await expectAccessible(page);
	expect(await smallTargets(page), `small tap targets on ${screenshot}`).toEqual([]);
	await page.screenshot({ path: screenshot, fullPage: true });
}

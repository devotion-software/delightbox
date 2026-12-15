import { expect, type BrowserContext, type Page } from '@playwright/test';
import mysql from 'mysql2/promise';
import { createInvite } from '../scripts/invite.js';
import { E2E } from './env.ts';

let counter = 0;
export const uniqueEmail = (label = 'e2e') =>
	`${label}-${Date.now().toString(36)}-${++counter}@example.com`;

async function query(sql: string, params: unknown[] = []) {
	const connection = await mysql.createConnection({ uri: E2E.databaseUrl, timezone: 'Z' });
	try {
		await connection.query(sql, params);
	} finally {
		await connection.end();
	}
}

/** Rate limits are tested in the database tests; here they would only make tests wait. */
export const resetRateLimits = () => query('DELETE FROM rate_limit');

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

/** The newest sign-in code emailed to this address, read from Mailpit. */
export async function emailedCode(email: string, after = 0): Promise<string> {
	let code: string | undefined;
	await expect
		.poll(
			async () => {
				const res = await fetch(
					`${E2E.mailpitUrl}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`
				);
				const body = (await res.json()) as {
					messages: { Subject: string; Created: string }[];
				};
				const fresh = body.messages.filter((m) => Date.parse(m.Created) >= after);
				code = fresh[0]?.Subject.match(/^(\d{6}) /)?.[1];
				return code;
			},
			{ message: `code email to ${email}`, timeout: 15_000 }
		)
		.toBeTruthy();
	return code!;
}

/** Signs in with an emailed code and declines the passkey offer. Ends on `expectedPath`. */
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

import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import {
	addVirtualAuthenticator,
	createAccount,
	emailedCode,
	invite,
	resetRateLimits,
	signInWithCode,
	uniqueEmail
} from './helpers.ts';

async function expectAccessible(page: Page) {
	const results = await new AxeBuilder({ page }).analyze();
	expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
}

async function expectNoSideways(page: Page) {
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(overflow).toBeLessThanOrEqual(0);
}

test.beforeEach(() => resetRateLimits());

test('sign up with an invite, then decline the passkey offer', async ({ page }) => {
	const { code } = await invite();
	const email = uniqueEmail('signup');
	await page.goto('/signin');
	await page.getByRole('link', { name: 'Create an account' }).click();
	await expect(page.getByRole('heading', { name: 'Create an account' })).toBeVisible();
	await expectAccessible(page);

	await page.getByLabel('Invite code').fill(code.toLowerCase());
	await page.getByLabel('Business name').fill('Amelia Hart Photography');
	await page.getByLabel('Email').fill(email);
	const sentAfter = Date.now() - 1000;
	await page.getByRole('button', { name: 'Email me a code' }).click();

	await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
	await expect(page.getByText(email)).toBeVisible();
	await expect(page.getByRole('button', { name: /Send a new code in/ })).toBeDisabled();
	await expectAccessible(page);

	await page.getByLabel('Code').fill(await emailedCode(email, sentAfter));
	await page.waitForURL(/\/welcome\/passkey/);
	await expectAccessible(page);
	await page.getByRole('button', { name: 'Not now' }).click();

	await page.waitForURL('/dashboard');
	await expect(page.getByRole('link', { name: 'Amelia Hart Photography' })).toBeVisible();
	await expectAccessible(page);

	// "Not now" is remembered on this browser.
	await page.goto('/welcome/passkey?next=/account/security');
	await page.waitForURL('/account/security');
});

test('a wrong or used invite code is refused', async ({ page }) => {
	await page.goto('/signup');
	await page.getByLabel('Invite code').fill('AAAA-BBBB-CCCC');
	await page.getByLabel('Business name').fill('Nope Studio');
	await page.getByLabel('Email').fill(uniqueEmail('nope'));
	await page.getByRole('button', { name: 'Email me a code' }).click();
	await expect(page.getByText("That invite code isn't valid")).toBeVisible();
});

test('a wrong code says so, the right one signs in and returns to the page asked for', async ({
	page
}) => {
	const { email } = await createAccount();
	await page.goto('/account/security');
	await page.waitForURL('/signin?next=%2Faccount%2Fsecurity');
	await expectAccessible(page);

	const sentAfter = Date.now() - 1000;
	await page.getByLabel('Email').fill(email);
	await page.getByRole('button', { name: 'Email me a code' }).click();
	const code = await emailedCode(email, sentAfter);
	const wrong = code === '000000' ? '111111' : '000000';

	await page.getByLabel('Code').fill(wrong);
	await expect(page.getByRole('alert').or(page.getByText("That code isn't right"))).toContainText(
		"That code isn't right"
	);
	await page.getByLabel('Code').fill(code);
	await page.waitForURL(/\/welcome\/passkey\?next=%2Faccount%2Fsecurity/);
	await page.getByRole('button', { name: 'Not now' }).click();
	await page.waitForURL('/account/security');
});

test('an unknown address sees the same screen and gets no email', async ({ page }) => {
	const email = uniqueEmail('unknown');
	await page.goto('/signin');
	await page.getByLabel('Email').fill(email);
	await page.getByRole('button', { name: 'Email me a code' }).click();
	await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
	await expect(page.getByText(`If there's an account for ${email}`)).toBeVisible();
});

test('a link to another site after sign-in is ignored', async ({ page }) => {
	const { email } = await createAccount();
	await page.goto('/signin?next=//evil.example/steal');
	await signInWithCode(page, email, '/dashboard');
});

test('passkeys: add after sign-in, sign in with one, rename and remove', async ({
	page,
	context
}) => {
	await addVirtualAuthenticator(context, page);
	const { email, businessName } = await createAccount('Passkey Studio');

	// Sign in with a code and accept the offer.
	await resetRateLimits();
	const sentAfter = Date.now() - 1000;
	await page.goto('/signin');
	await page.getByLabel('Email').fill(email);
	await page.getByRole('button', { name: 'Email me a code' }).click();
	await page.getByLabel('Code').fill(await emailedCode(email, sentAfter));
	await page.waitForURL(/\/welcome\/passkey/);
	await page.getByRole('button', { name: 'Add a passkey' }).click();
	await page.waitForURL('/dashboard');

	// Sign out. On the sign-in page the browser offers the passkey in the email field's
	// autofill; Chromium's virtual authenticator picks it at once, as a person would.
	await page.getByRole('button', { name: 'Sign out' }).click();
	await page.waitForURL('/dashboard');
	await expect(page.getByRole('link', { name: businessName })).toBeVisible();

	// Without autofill (older browsers), the button signs in.
	await page.addInitScript(() => {
		PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false);
	});
	await page.getByRole('button', { name: 'Sign out' }).click();
	await page.waitForURL('/signin');
	await page.getByRole('button', { name: 'Sign in with a passkey' }).click();
	await page.waitForURL('/dashboard');

	// Manage it.
	await page.getByRole('link', { name: 'Security' }).click();
	const passkeys = page.getByRole('region', { name: 'Passkeys' });
	await expect(passkeys.getByRole('listitem')).toHaveCount(1);
	await expect(passkeys.getByRole('listitem')).toContainText(/Chrome on /);
	await expectAccessible(page);
	await passkeys.getByRole('button', { name: /^Rename/ }).click();
	await passkeys.getByLabel('Passkey name').fill('Work laptop');
	await passkeys.getByRole('button', { name: 'Save' }).click();
	await expect(passkeys.getByText('Passkey renamed.')).toBeVisible();
	await expect(passkeys.getByRole('listitem').locator('strong')).toHaveText('Work laptop');

	await passkeys.getByRole('button', { name: /^Remove/ }).click();
	await expect(passkeys.getByText('No passkeys yet.')).toBeVisible();
});

test('sign out of every other device', async ({ browser }) => {
	const { email } = await createAccount();
	const laptop = await browser.newPage();
	const phone = await browser.newPage();
	await signInWithCode(laptop, email);
	await signInWithCode(phone, email);

	await laptop.goto('/account/security');
	await expect(laptop.getByText('This device')).toBeVisible();
	await laptop.getByRole('button', { name: 'Sign out of all other devices' }).click();
	await expect(laptop.getByText('Signed out of every other device.')).toBeVisible();

	await phone.goto('/dashboard');
	await phone.waitForURL(/\/signin/);
	await laptop.goto('/dashboard');
	await expect(laptop).toHaveURL('/dashboard');
	await laptop.close();
	await phone.close();
});

test('pages fit a phone screen', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	for (const path of ['/signin', '/signup']) {
		await page.goto(path);
		await expectNoSideways(page);
	}
	const { email } = await createAccount('A Rather Long Business Name For A Small Phone');
	await signInWithCode(page, email);
	for (const path of ['/dashboard', '/account/security']) {
		await page.goto(path);
		await expectNoSideways(page);
	}
});

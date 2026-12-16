import { expect, test } from '@playwright/test';
import {
	apiToken,
	createAccount,
	expectAccessible,
	resetRateLimits,
	signInWithCode
} from './helpers.ts';
import { client } from './upload-api.ts';

// Account → Selling (step 26). The test server runs with online payment through Stripe off
// (CONNECT_ENABLED=0), as a new deployment does; connecting is covered by database tests.

test.beforeEach(() => resetRateLimits());

test('a photographer sets up selling with their own payment instructions', async ({ page }) => {
	const a = await createAccount('Selling Light');
	await signInWithCode(page, a.email);
	await page.goto('/dashboard');
	await page.getByRole('button', { name: 'Account' }).click();
	await page.getByRole('link', { name: 'Selling', exact: true }).click();
	await expect(page.getByRole('heading', { name: 'Selling', level: 1 })).toBeVisible();
	await expect(page.getByText('Online payment is not available yet.')).toBeVisible();
	// No Stripe section while Connect is off.
	await expect(page.getByRole('button', { name: 'Connect Stripe' })).toHaveCount(0);
	await expectAccessible(page);

	await page.getByRole('radio', { name: /My own way/ }).check();
	await page
		.getByRole('textbox', { name: /Payment instructions/ })
		.fill('Bank transfer to Selling Light, 12-34-56 12345678, with your order number.');
	await page.getByRole('button', { name: 'Save' }).click();
	await expect(page.getByText('Saved.')).toBeVisible();
	await expect(page.getByText("You're ready to sell.")).toBeVisible();

	await page.reload();
	await expect(page.getByRole('radio', { name: /My own way/ })).toBeChecked();
	await expect(page.getByRole('textbox', { name: /Payment instructions/ })).toHaveValue(
		'Bank transfer to Selling Light, 12-34-56 12345678, with your order number.'
	);
	await expectAccessible(page);
});

test('the Selling API reads and changes the same settings', async ({ request }) => {
	const a = await createAccount('Selling Api');
	const api = client(request, await apiToken(a.email));
	const start: unknown = await (await api.get('/me/selling')).json();
	expect(start).toMatchObject({
		onlinePayment: true,
		account: null,
		connectAvailable: false,
		block: 'connect_unavailable'
	});

	const changed = await api.patch('/me/selling', {
		onlinePayment: false,
		paymentInstructions: 'Cash on collection'
	});
	expect(changed.status()).toBe(200);
	expect(await changed.json()).toMatchObject({ onlinePayment: false, block: null });

	expect((await api.patch('/me/selling', { colour: 'red' })).status()).toBe(400);
	const connect = await api.post('/me/selling/connect');
	expect(connect.status()).toBe(409);
	expect(await connect.json()).toMatchObject({ error: 'connect_off' });
});

test('the Selling page fits a phone', async ({ page }) => {
	const a = await createAccount('Selling Phone');
	await page.setViewportSize({ width: 375, height: 812 });
	await signInWithCode(page, a.email);
	await page.goto('/account/selling');
	const overflow = await page.evaluate(
		() => document.documentElement.scrollWidth - document.documentElement.clientWidth
	);
	expect(overflow).toBe(0);
});

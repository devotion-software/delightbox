import { expect, test, type Page } from '@playwright/test';
import { createAccount, expectAccessible, expectNoSideways, signInWithCode } from './helpers.ts';

async function signedIn(page: Page, businessName = 'Harbour Light Studio') {
	const { email } = await createAccount(businessName);
	await page.goto('/signin');
	await signInWithCode(page, email);
}

async function createAlbum(page: Page, title: string, shootDate?: string) {
	await page.getByRole('button', { name: 'Create new album' }).first().click();
	const dialog = page.getByRole('dialog', { name: 'New album' });
	await dialog.getByLabel('Title', { exact: true }).fill(title);
	if (shootDate) await dialog.getByLabel('Shoot date').fill(shootDate);
	await dialog.getByRole('button', { name: 'Create album' }).click();
	await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}

test('create an album, edit it, manage folders, delete and restore it', async ({ page }) => {
	await signedIn(page);
	await expect(page.getByRole('heading', { name: 'No albums yet' })).toBeVisible();
	await expectAccessible(page);

	// Create from the dialog; the starting point defaults to Editorial.
	await page.getByRole('button', { name: 'Create new album' }).first().click();
	const dialog = page.getByRole('dialog', { name: 'New album' });
	await expect(dialog.getByRole('radio', { name: /Editorial/ })).toBeChecked();
	await expectAccessible(page);
	await dialog.getByRole('button', { name: 'Cancel' }).click();
	await expect(dialog).toBeHidden();
	await createAlbum(page, 'Amelia & Tom', '2026-06-14');
	await expect(page.getByText('No photos yet · Draft')).toBeVisible();
	await expectAccessible(page);

	// Details.
	const details = page.getByRole('region', { name: 'Details' });
	await details.getByLabel('Title', { exact: true }).fill('Amelia and Tom');
	await details.getByRole('button', { name: 'Save details' }).click();
	await expect(details.getByText('Saved.')).toBeVisible();
	await expect(page.getByRole('heading', { level: 1, name: 'Amelia and Tom' })).toBeVisible();
	await page.reload();
	await expect(details.getByLabel('Shoot date')).toHaveValue('2026-06-14');

	// Folders: add two, rename one, delete one (asks first).
	const folders = page.getByRole('region', { name: 'Folders' });
	for (const name of ['Getting ready', 'Ceremony']) {
		await folders.getByLabel('New folder').fill(name);
		await folders.getByRole('button', { name: 'Add folder' }).click();
		await expect(folders.getByRole('listitem').filter({ hasText: name })).toBeVisible();
	}
	await expect(folders.getByLabel('New folder')).toHaveValue('');
	await folders.getByRole('button', { name: 'Rename Ceremony' }).click();
	await folders.getByLabel('Folder name').fill('The ceremony');
	await folders.getByRole('button', { name: 'Save' }).click();
	await expect(folders.getByRole('listitem').filter({ hasText: 'The ceremony' })).toBeVisible();

	await folders.getByRole('button', { name: 'Delete Getting ready' }).click();
	const confirm = page.getByRole('dialog', { name: 'Delete Getting ready?' });
	await expect(confirm).toContainText('The folder is empty.');
	await expectAccessible(page);
	await confirm.getByRole('button', { name: 'Delete folder' }).click();
	await expect(folders.getByRole('listitem')).toHaveCount(1);
	await expect(folders.getByRole('listitem')).toContainText('The ceremony');

	// Delete the album; it moves to Recently deleted and can be restored.
	await page
		.getByRole('region', { name: 'Delete album' })
		.getByRole('button', { name: 'Delete album' })
		.click();
	await page
		.getByRole('dialog', { name: 'Delete Amelia and Tom?' })
		.getByRole('button', { name: 'Delete album' })
		.click();
	await page.waitForURL('**/dashboard');
	const deleted = page.getByRole('region', { name: 'Recently deleted' });
	await expect(deleted).toContainText('Amelia and Tom');
	await expect(deleted).toContainText('30 days left');
	await expectAccessible(page);
	await deleted.getByRole('button', { name: 'Restore Amelia and Tom' }).click();
	await expect(page.getByText('Album restored.')).toBeVisible();
	await expect(deleted).toBeHidden();

	const card = page.getByRole('list', { name: 'Albums' }).getByRole('listitem');
	await expect(card).toContainText('Amelia and Tom');
	await expect(card).toContainText('No photos yet · Draft');
	await card.getByRole('link', { name: 'Manage Amelia and Tom' }).click();
	await expect(page.getByRole('heading', { level: 1, name: 'Amelia and Tom' })).toBeVisible();

	// Clicking anywhere on the card opens the album too: here, its cover.
	await page
		.getByRole('navigation', { name: 'Main' })
		.getByRole('link', { name: 'Albums' })
		.click();
	// The card's link lies over its title and cover, so these click those points on the screen.
	await card.getByRole('heading', { name: 'Amelia and Tom' }).click({ force: true });
	await expect(page.getByRole('heading', { level: 1, name: 'Amelia and Tom' })).toBeVisible();
	await page.goBack();
	await card.locator('svg, img').first().click({ force: true });
	await expect(page.getByRole('heading', { level: 1, name: 'Amelia and Tom' })).toBeVisible();
});

test('the Account menu shows this month and storage; the tab has the Delightbox icon', async ({
	page
}) => {
	await signedIn(page);
	await expect(page.locator('link[rel="icon"][type="image/svg+xml"]')).toHaveCount(1);
	await expect(page.getByText('This month (estimate)')).toBeHidden();
	await page.getByRole('button', { name: 'Account' }).click();
	const menu = page.locator('#account-menu');
	await expect(menu.getByText('This month (estimate)')).toBeVisible();
	await expect(menu).toContainText('£0.00');
	await expect(menu.getByText('Stored')).toBeVisible();
	await expect(menu).toContainText('0 GB');
	// Nothing waiting: no badge on Orders.
	await expect(page.getByRole('link', { name: 'Orders', exact: true })).toBeVisible();
	const icon = await page.request.get('/apple-touch-icon.png');
	expect(icon.headers()['content-type']).toBe('image/png');
});

test('says what is wrong with a bad title', async ({ page }) => {
	await signedIn(page);
	await createAlbum(page, 'Keep me');
	const details = page.getByRole('region', { name: 'Details' });
	await details.getByLabel('Title', { exact: true }).fill('   ');
	await details
		.getByLabel('Title', { exact: true })
		.evaluate((el: HTMLInputElement) => (el.required = false));
	await details.getByRole('button', { name: 'Save details' }).click();
	await expect(details.getByText('Enter a title of up to 200 characters.')).toBeVisible();
	await expect(page.getByRole('heading', { level: 1, name: 'Keep me' })).toBeVisible();
});

test("one photographer cannot open another's album page", async ({ page, browser }) => {
	await signedIn(page, 'Owner Studio');
	await createAlbum(page, 'Mine');
	const albumUrl = page.url();

	const other = await browser.newPage();
	await signedIn(other, 'Other Studio');
	const res = await other.goto(albumUrl);
	expect(res?.status()).toBe(404);
	await other.close();
});

test('the Appearance page sets the theme, remembered across reloads', async ({ page }) => {
	await page.emulateMedia({ colorScheme: 'light' });
	await signedIn(page);
	const background = () =>
		page.locator('.admin').evaluate((el) => getComputedStyle(el).backgroundColor);
	expect(await background()).toBe('rgb(255, 255, 255)');

	await page.getByRole('button', { name: 'Account' }).click();
	await page.getByRole('link', { name: 'Appearance' }).click();
	await page.waitForURL('/account/appearance');
	await expect(page.getByRole('radio', { name: /Match this device/ })).toBeChecked();
	await expectAccessible(page);

	await page.getByRole('radio', { name: /^Dark/ }).check();
	await expect(page.getByText('Saved.')).toBeVisible();
	await expect.poll(background).toBe('rgb(18, 18, 18)');
	await expectAccessible(page);

	await page.reload();
	expect(await background()).toBe('rgb(18, 18, 18)');
	await expect(page.getByRole('radio', { name: /^Dark/ })).toBeChecked();
	await page.getByRole('radio', { name: /^Light/ }).check();
	await expect.poll(background).toBe('rgb(255, 255, 255)');

	// Back to matching the device: a dark device setting shows dark.
	await page.emulateMedia({ colorScheme: 'dark' });
	await page.getByRole('radio', { name: /Match this device/ }).check();
	await expect.poll(background).toBe('rgb(18, 18, 18)');
	await page.reload();
	expect(await background()).toBe('rgb(18, 18, 18)');
	await expect(page.getByRole('radio', { name: /Match this device/ })).toBeChecked();
});

test('fits a phone screen', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 740 });
	await signedIn(page);
	await createAlbum(page, 'A rather long album title for a small screen');
	await expectNoSideways(page);
	await page.getByRole('link', { name: '← Albums' }).click();
	await expectNoSideways(page);
	await page.getByRole('button', { name: 'Account' }).click();
	await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
	await expectNoSideways(page);
});

test('categories: file albums in several, filter the Albums page, rename and delete', async ({
	page
}) => {
	await signedIn(page, 'Category Light');
	await createAlbum(page, 'Amelia & Tom');
	const categories = page.getByRole('region', { name: 'Categories' });
	await categories.getByLabel('Add a category').fill('Weddings');
	await categories.getByRole('button', { name: 'Add' }).click();
	await expect(categories.getByText('Added to Weddings.')).toBeVisible();
	await expect(categories.getByRole('checkbox', { name: 'Weddings' })).toBeChecked();
	await categories.getByLabel('New category').fill('Summer');
	await categories.getByRole('button', { name: 'Add' }).click();
	await expect(categories.getByRole('checkbox', { name: 'Summer' })).toBeChecked();
	// The same name again, in another case.
	await categories.getByLabel('New category').fill('weddings');
	await categories.getByRole('button', { name: 'Add' }).click();
	await expect(categories.getByText('You already have a category with that name.')).toBeVisible();
	await expectAccessible(page);

	const main = page.getByRole('navigation', { name: 'Main' });
	await main.getByRole('link', { name: 'Albums' }).click();
	await createAlbum(page, 'Rosa portraits');
	await page
		.getByRole('region', { name: 'Categories' })
		.getByRole('checkbox', { name: 'Summer' })
		.check();
	await expect(page.getByRole('region', { name: 'Categories' }).getByText('Saved.')).toBeVisible();

	// Filter buttons.
	await main.getByRole('link', { name: 'Albums' }).click();
	const filters = page.getByRole('navigation', { name: 'Categories' });
	await expect(filters.getByRole('link', { name: 'All' })).toHaveAttribute('aria-current', 'page');
	await filters.getByRole('link', { name: 'Weddings 1' }).click();
	const list = page.getByRole('list', { name: 'Albums in Weddings' });
	await expect(list.getByRole('listitem')).toHaveCount(1);
	await expect(list).toContainText('Amelia & Tom');
	await filters.getByRole('link', { name: 'Summer 2' }).click();
	await expect(
		page.getByRole('list', { name: 'Albums in Summer' }).getByRole('listitem')
	).toHaveCount(2);
	await expectAccessible(page);
	await page.goBack();
	await expect(page.getByRole('list', { name: 'Albums in Weddings' })).toBeVisible();

	// Rename and delete; the albums stay.
	await filters.getByRole('button', { name: 'Edit categories' }).click();
	const dialog = page.getByRole('dialog', { name: 'Categories' });
	await expectAccessible(page);
	await dialog.getByLabel('Name of Summer').fill('Summer 2026');
	await dialog.getByRole('button', { name: 'Rename Summer' }).click();
	await expect(filters.getByRole('link', { name: 'Summer 2026 2' })).toBeVisible();
	await dialog.getByRole('button', { name: 'Delete Weddings' }).click();
	await expect(filters.getByRole('link', { name: /^Weddings/ })).toHaveCount(0);
	await dialog.getByRole('button', { name: 'Done' }).click();
	await filters.getByRole('link', { name: 'All' }).click();
	await expect(page.getByRole('list', { name: 'Albums' }).getByRole('listitem')).toHaveCount(2);
	await expectNoSideways(page);
});

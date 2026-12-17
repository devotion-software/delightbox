import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { GB } from '../billing.ts';
import { createAccountDeletion, DeletionRefusedError } from './account-deletion.ts';
import type { OutboxMessage } from './data/email-outbox.ts';
import { InvalidInputError } from './data/errors.ts';
import { newId } from './ids.ts';
import {
	adminAction,
	album,
	clientOrder,
	clientOrderItem,
	clientOrderPrint,
	contentReport,
	invoice,
	photo,
	photographer,
	printProduct,
	printSize,
	sellerAccount,
	session,
	usageSnapshot,
	user
} from './data/schema.ts';
import { makeAccount, testDataLayer } from './data/test-fixtures.ts';
import { createStripeBilling } from './stripe-billing.ts';
import { createFakeStripe } from './stripe-fake.ts';

// Account deletion (step 25): the emailed code, what stops a photographer, the final bills,
// and that everything owned goes while other accounts are untouched. Months far in the future
// keep these bills apart from other tests' data.

const env = testDataLayer();
afterAll(() => env.pool.end());

let stripe: ReturnType<typeof createFakeStripe>;
let billing: ReturnType<typeof createStripeBilling>;
let sent: OutboxMessage[];
let deletion: ReturnType<typeof createAccountDeletion>;

function wire(gateway: ReturnType<typeof createFakeStripe>['gateway'] | null) {
	billing = createStripeBilling({
		data: env.data,
		gateway,
		origin: 'https://delightbox.test',
		now: () => env.clock.now
	});
	deletion = createAccountDeletion({
		data: env.data,
		stripeBilling: billing,
		sendEmail: (m) => {
			sent.push(m);
			return Promise.resolve();
		},
		appName: 'Delightbox',
		now: () => env.clock.now
	});
}

beforeEach(() => {
	env.clock.now = new Date('2032-03-15T12:00:00Z');
	stripe = createFakeStripe();
	sent = [];
	wire(stripe.gateway);
});

/** An account with a sign-in and a session. */
async function account(name: string) {
	const a = await makeAccount(env, name);
	const userId = newId();
	const email = `${userId}@deletion.test`;
	const now = new Date();
	await env.db.insert(user).values({ id: userId, name, email, createdAt: now, updatedAt: now });
	await env.db.update(photographer).set({ userId }).where(eq(photographer.id, a.id));
	await env.db.insert(session).values({
		id: newId(),
		userId,
		token: newId(),
		expiresAt: new Date(Date.now() + 3600_000),
		createdAt: now,
		updatedAt: now
	});
	return { ...a, userId, email };
}

async function addCard(photographerId: string) {
	const url = await billing.startCardSetup(photographerId);
	const { sessionId } = stripe.completeSession(url, '4242');
	expect(await billing.finishCardSetup(photographerId, sessionId)).toBe(true);
}

/** The code from the newest deletion email. */
function emailedCode() {
	const email = sent.findLast((m) => m.kind === 'deletion_code');
	return /\b(\d{6})\b/.exec(email?.text ?? '')?.[1] ?? '';
}

const exists = async (photographerId: string) =>
	(await env.db.select().from(photographer).where(eq(photographer.id, photographerId))).length > 0;

async function storeDays(photographerId: string, month: string, days: number, gb: number) {
	for (let d = 1; d <= days; d++)
		await env.db.insert(usageSnapshot).values({
			photographerId,
			day: `${month}-${String(d).padStart(2, '0')}`,
			bytes: gb * GB,
			takenAt: new Date()
		});
}

describe('deleting your own account', () => {
	it('needs the emailed code, then removes everything owned and nothing else', async () => {
		const a = await account('Leaving Studio');
		const other = await account('Staying Studio');
		const [{ urlKey }] = await env.db
			.select({ urlKey: album.urlKey })
			.from(album)
			.where(eq(album.id, a.albumId));
		expect(await env.data.findGalleryByKey(urlKey)).not.toBeNull();

		const preview = await deletion.preview(a.id);
		// The fixture's account has one order awaiting payment.
		expect(preview).toMatchObject({
			albums: 3,
			photos: 4,
			storedBytes: 80_000_000,
			orders: 1,
			ordersWaiting: 1,
			stripeConnected: false,
			refusal: null
		});
		await env.data.forPhotographer(a.id).selling.saveAccount(`acct_leaving_${a.id}`);
		await env.data.forPhotographer(a.id).priceList.replace({
			postagePence: 250,
			products: [
				{
					name: 'Print',
					sizes: [{ label: '', unit: 'in', widthTenths: 70, heightTenths: 50, pricePence: 800 }]
				}
			]
		});
		expect((await deletion.preview(a.id)).stripeConnected).toBe(true);

		await deletion.requestCode(a.id);
		const codeEmail = sent.at(-1)!;
		expect(codeEmail).toMatchObject({ kind: 'deletion_code', to: a.email, priority: 0 });
		expect(codeEmail.wipeAt).toBeInstanceOf(Date);
		const code = emailedCode();
		expect(code).toMatch(/^\d{6}$/);

		const wrong = code === '000000' ? '111111' : '000000';
		await expect(deletion.confirm(a.id, wrong)).rejects.toBeInstanceOf(InvalidInputError);
		// Another account's code does nothing to this one.
		await deletion.requestCode(other.id);
		await expect(deletion.confirm(a.id, emailedCode())).rejects.toBeInstanceOf(InvalidInputError);
		expect(await exists(a.id)).toBe(true);

		const done = await deletion.confirm(a.id, ` ${code.slice(0, 3)}-${code.slice(3)} `);
		expect(done.keys.length).toBeGreaterThan(0);
		expect(await exists(a.id)).toBe(false);
		expect(await env.db.select().from(user).where(eq(user.id, a.userId))).toEqual([]);
		expect(await env.db.select().from(session).where(eq(session.userId, a.userId))).toEqual([]);
		expect(await env.db.select().from(photo).where(eq(photo.photographerId, a.id))).toEqual([]);
		expect(await env.data.findGalleryByKey(urlKey)).toBeNull();
		// Orders, their items and the Stripe connection go with the account (step 30).
		expect(
			await env.db.select().from(clientOrder).where(eq(clientOrder.photographerId, a.id))
		).toEqual([]);
		expect(
			await env.db.select().from(clientOrderItem).where(eq(clientOrderItem.photographerId, a.id))
		).toEqual([]);
		expect(
			await env.db.select().from(clientOrderPrint).where(eq(clientOrderPrint.photographerId, a.id))
		).toEqual([]);
		expect(
			await env.db.select().from(sellerAccount).where(eq(sellerAccount.photographerId, a.id))
		).toEqual([]);
		// And the price list (step 31).
		expect(
			await env.db.select().from(printProduct).where(eq(printProduct.photographerId, a.id))
		).toEqual([]);
		expect(await env.db.select().from(printSize).where(eq(printSize.photographerId, a.id))).toEqual(
			[]
		);
		expect(await env.data.forPhotographer(other.id).orders.count()).toBe(1);

		const goodbye = sent.at(-1)!;
		expect(goodbye).toMatchObject({ kind: 'account_deleted', to: a.email });
		expect(goodbye.photographerId).toBeUndefined();
		expect(goodbye.text).toContain('nothing more to pay');

		expect(await exists(other.id)).toBe(true);
		expect(await env.data.forPhotographer(other.id).albums.list()).toHaveLength(2);
	});

	it('stops a code after 3 tries and after 10 minutes', async () => {
		const a = await account('Code Rules');
		await deletion.requestCode(a.id);
		const code = emailedCode();
		const wrong = code === '000000' ? '111111' : '000000';
		for (let i = 0; i < 3; i++)
			await expect(deletion.confirm(a.id, wrong)).rejects.toBeInstanceOf(InvalidInputError);
		await expect(deletion.confirm(a.id, code)).rejects.toBeInstanceOf(InvalidInputError);

		await deletion.requestCode(a.id);
		const fresh = emailedCode();
		env.clock.now = new Date(env.clock.now.getTime() + 11 * 60_000);
		await expect(deletion.confirm(a.id, fresh)).rejects.toBeInstanceOf(InvalidInputError);
		expect(await exists(a.id)).toBe(true);
	});

	it('is refused while suspended, reported or owing, with no code sent', async () => {
		const refusedWith = async (photographerId: string, code: string) => {
			const before = sent.length;
			const error = await deletion.requestCode(photographerId).catch((e: unknown) => e);
			expect(error).toBeInstanceOf(DeletionRefusedError);
			expect((error as DeletionRefusedError).code).toBe(code);
			expect((await deletion.preview(photographerId)).refusal?.code).toBe(code);
			expect(sent.length).toBe(before);
		};

		const suspended = await account('Suspended Leaver');
		await env.data.admin.suspend('admin@test', suspended.id, 'Unpaid');
		await refusedWith(suspended.id, 'suspended');

		const reported = await account('Reported Leaver');
		await env.data.contentReports.create(
			{ albumId: reported.albumId, photographerId: reported.id },
			{ category: 'privacy', details: 'A photo of me I did not agree to', reporterEmail: '' }
		);
		await refusedWith(reported.id, 'report_open');

		const owing = await account('Owing Leaver');
		await env.db.insert(invoice).values({
			photographerId: owing.id,
			month: '2032-01',
			averageBytes: 30 * GB,
			amountPence: 145,
			status: 'failed'
		});
		await refusedWith(owing.id, 'payment_overdue');
		expect(await exists(owing.id)).toBe(true);
	});
});

describe('final bills', () => {
	it('bills last month and this month so far to the card, then removes the card', async () => {
		const a = await account('Final Bill');
		await addCard(a.id);
		await storeDays(a.id, '2032-02', 29, 30);
		await storeDays(a.id, '2032-03', 14, 30);

		await deletion.requestCode(a.id);
		const { billedPence } = await deletion.confirm(a.id, emailedCode());
		// February: 30 GB all month, 29 GB over the free 1 GB at 5p. March: 14 days of 30 GB
		// and today's 80 MB over 31 days is about 13.6 GB, under the £1 minimum.
		expect(billedPence).toBe(145 + 100);
		const charged = [...stripe.invoices.values()].filter((i) => i.invoiceId && !i.byEmail);
		expect(charged.map((i) => [i.amountPence, i.status])).toEqual(
			expect.arrayContaining([
				[145, 'paid'],
				[100, 'paid']
			])
		);
		expect(stripe.detached).toHaveLength(1);
		expect(sent.at(-1)?.text).toContain('£2.45');
	});

	it('does not delete when the card declines; an admin still can', async () => {
		const a = await account('Declined Leaver');
		await addCard(a.id);
		await storeDays(a.id, '2032-03', 14, 30);
		stripe.settings.decline.add(a.id);

		await deletion.requestCode(a.id);
		const error = await deletion.confirm(a.id, emailedCode()).catch((e: unknown) => e);
		expect((error as DeletionRefusedError).code).toBe('final_bill_unpaid');
		expect(await exists(a.id)).toBe(true);
		expect(stripe.detached).toHaveLength(0);

		await env.data.admin.deleteAccount('admin@test', a.id, 'Closing at their request', () =>
			deletion.byAdmin(a.id)
		);
		expect(await exists(a.id)).toBe(false);
		const record = await env.db
			.select()
			.from(adminAction)
			.where(eq(adminAction.photographerId, a.id));
		expect(record.map((r) => [r.action, r.reason])).toContainEqual([
			'delete_account',
			'Closing at their request'
		]);
		expect(sent.at(-1)?.text).toContain('Delightbox has deleted the account');
	});

	it('emails the bill when there is no card, and deletes', async () => {
		const a = await account('No Card Leaver');
		await storeDays(a.id, '2032-02', 29, 30);
		await deletion.requestCode(a.id);
		await deletion.confirm(a.id, emailedCode());
		expect(await exists(a.id)).toBe(false);
		const emailed = [...stripe.invoices.values()].filter((i) => i.byEmail && i.amountPence === 145);
		expect(emailed).toHaveLength(1);
	});

	it('charges nothing while card payments are off', async () => {
		wire(null);
		const a = await account('Billing Off Leaver');
		await storeDays(a.id, '2032-02', 29, 30);
		await deletion.requestCode(a.id);
		expect((await deletion.confirm(a.id, emailedCode())).billedPence).toBe(0);
		expect(await exists(a.id)).toBe(false);
		expect(stripe.invoices.size).toBe(0);
	});
});

describe('records kept', () => {
	it('keeps reports about the account after it goes', async () => {
		const a = await account('Reported Then Deleted');
		const reportId = await env.data.contentReports.create(
			{ albumId: a.albumId, photographerId: a.id },
			{ category: 'copyright', details: 'These are my photos, not theirs', reporterEmail: '' }
		);
		await env.data.admin.resolveReport('admin@test', reportId, 'Asked the photographer');
		await deletion.byAdmin(a.id);
		const [kept] = await env.db.select().from(contentReport).where(eq(contentReport.id, reportId));
		expect(kept).toMatchObject({ photographerId: a.id, status: 'resolved' });
	});
});

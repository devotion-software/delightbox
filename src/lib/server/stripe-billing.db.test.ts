import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { GB } from '../billing.ts';
import { newId } from './ids.ts';
import { invoice, photographer, usageSnapshot, user } from './data/schema.ts';
import { makeAccount, testDataLayer } from './data/test-fixtures.ts';
import { createStripeBilling, invoiceDescription } from './stripe-billing.ts';
import { createFakeStripe } from './stripe-fake.ts';

// Stripe billing (step 22): cards, the monthly run and webhook events, against a fake Stripe.
// Months far in the future keep these bills apart from other tests' data.

const env = testDataLayer();
afterAll(() => env.pool.end());

let stripe: ReturnType<typeof createFakeStripe>;
let billing: ReturnType<typeof createStripeBilling>;
beforeEach(() => {
	stripe = createFakeStripe();
	billing = createStripeBilling({
		data: env.data,
		gateway: stripe.gateway,
		origin: 'https://delightbox.test',
		now: () => env.clock.now
	});
});

/** An account with a sign-in (Stripe customers need an email). */
async function account(name: string) {
	const a = await makeAccount(env, name);
	const userId = newId();
	await env.db.insert(user).values({
		id: userId,
		name,
		email: `${userId}@billing.test`,
		createdAt: new Date(),
		updatedAt: new Date()
	});
	await env.db.update(photographer).set({ userId }).where(eq(photographer.id, a.id));
	return a;
}

/** Stores `gb` every day of a month. */
async function storeAllMonth(photographerId: string, month: string, days: number, gb: number) {
	for (let d = 1; d <= days; d++)
		await env.db.insert(usageSnapshot).values({
			photographerId,
			day: `${month}-${String(d).padStart(2, '0')}`,
			bytes: gb * GB,
			takenAt: new Date()
		});
}

async function addCard(photographerId: string, last4 = '4242') {
	const url = await billing.startCardSetup(photographerId);
	const { sessionId, card } = stripe.completeSession(url, last4);
	expect(await billing.finishCardSetup(photographerId, sessionId)).toBe(true);
	return card;
}

const invoicesOf = (photographerId: string) =>
	env.data.forPhotographer(photographerId).billing.invoices();

describe('cards', () => {
	it('makes one Stripe customer and saves the card from Checkout', async () => {
		const a = await account('Card owner');
		const url = await billing.startCardSetup(a.id);
		expect(url).toMatch(/^https:\/\/checkout\.stripe\.test\//);
		await billing.startCardSetup(a.id);
		expect([...stripe.customers.values()].filter((c) => c.photographerId === a.id)).toHaveLength(1);

		const card = await addCard(a.id);
		const saved = await env.data.forPhotographer(a.id).billing.customer();
		expect(saved).toMatchObject({
			paymentMethodId: card.paymentMethodId,
			cardBrand: 'visa',
			cardLast4: '4242',
			cardExpMonth: 8,
			cardExpYear: 2029
		});
		expect(stripe.customers.get(saved.stripeCustomerId)!.defaultCard).toBe(card.paymentMethodId);
	});

	it("ignores a Checkout session for another photographer's customer", async () => {
		const a = await account('Session owner');
		const b = await account('Session thief');
		await billing.startCardSetup(b.id);
		const url = await billing.startCardSetup(a.id);
		const { sessionId } = stripe.completeSession(url);
		expect(await billing.finishCardSetup(b.id, sessionId)).toBe(false);
		expect((await env.data.forPhotographer(b.id).billing.customer()).paymentMethodId).toBeNull();
	});

	it('replacing the card detaches the old one and retries unpaid bills', async () => {
		const a = await account('Replacing');
		const old = await addCard(a.id, '1111');
		await env.data.stripeRecords.recordBill({
			photographerId: a.id,
			month: '2031-01',
			averageBytes: 40 * GB,
			amountPence: 195
		});
		await env.db
			.update(invoice)
			.set({ status: 'failed', stripeInvoiceId: `in_failed_${a.id}` })
			.where(eq(invoice.photographerId, a.id));
		await addCard(a.id, '2222');
		expect(stripe.detached).toContain(old.paymentMethodId);
		expect(stripe.retried).toEqual([`in_failed_${a.id}`]);

		await billing.removeCard(a.id);
		const after = await env.data.forPhotographer(a.id).billing.customer();
		expect(after).toMatchObject({ paymentMethodId: null, cardLast4: null });
	});
});

describe('the monthly run', () => {
	it('bills last month once, from the 2nd: card charged, no card emailed, £0 kept', async () => {
		const carded = await account('Carded');
		const emailed = await account('Emailed');
		const free = await account('Free');
		await addCard(carded.id);
		await storeAllMonth(carded.id, '2031-05', 31, 40);
		await storeAllMonth(emailed.id, '2031-05', 31, 100);
		await storeAllMonth(free.id, '2031-05', 31, 0.5);

		env.clock.now = new Date('2031-06-01T12:00:00Z');
		expect(await billing.billLastMonth()).toEqual({ recorded: 0, sent: 0, failed: 0 });

		env.clock.now = new Date('2031-06-02T01:00:00Z');
		const run = await billing.billLastMonth();
		expect(run.recorded).toBeGreaterThanOrEqual(3);
		expect(run.failed).toBe(0);

		const [c] = await invoicesOf(carded.id);
		expect(c).toMatchObject({
			month: '2031-05',
			averageBytes: 40 * GB,
			amountPence: 195,
			status: 'paid',
			collection: 'card'
		});
		expect(c.hostedUrl).toMatch(/^https:\/\/invoice\.stripe\.test\//);
		const sentCard = stripe.invoices.get(c.stripeInvoiceId!)!;
		expect(sentCard).toMatchObject({ amountPence: 195, byEmail: false, invoiceId: c.id });

		const [e] = await invoicesOf(emailed.id);
		expect(e).toMatchObject({ amountPence: 495, status: 'open', collection: 'email' });
		expect(stripe.invoices.get(e.stripeInvoiceId!)!.byEmail).toBe(true);

		const [f] = await invoicesOf(free.id);
		expect(f).toMatchObject({ amountPence: 0, status: 'free', stripeInvoiceId: null });

		// Again the same day and the next: nothing more is recorded or sent for these accounts.
		const before = stripe.invoices.size;
		await billing.billLastMonth();
		env.clock.now = new Date('2031-06-03T01:00:00Z');
		await billing.billLastMonth();
		expect(stripe.invoices.size).toBe(before);
		expect(await invoicesOf(carded.id)).toHaveLength(1);
		env.clock.now = new Date();
	});

	it('carries on with the same Stripe invoice after a failed send', async () => {
		const a = await account('Retried');
		await addCard(a.id);
		await storeAllMonth(a.id, '2031-08', 31, 21);
		env.clock.now = new Date('2031-09-02T03:00:00Z');
		stripe.settings.failAfterCreate.add(a.id);
		await billing.billLastMonth();
		const [first] = await invoicesOf(a.id);
		expect(first).toMatchObject({
			status: 'pending',
			sendAttempts: 1,
			lastError: 'Stripe is down'
		});
		expect(first.stripeInvoiceId).not.toBeNull();

		await billing.billLastMonth();
		const [second] = await invoicesOf(a.id);
		expect(second).toMatchObject({ status: 'paid', stripeInvoiceId: first.stripeInvoiceId });
		expect([...stripe.invoices.values()].filter((i) => i.invoiceId === first.id)).toHaveLength(1);
		env.clock.now = new Date();
	});

	it('describes the bill on the invoice', () => {
		expect(invoiceDescription('2031-05', 40.2 * GB)).toBe('Storage, May 2031: average 40.2 GB');
	});
});

describe('webhook events', () => {
	async function sentBill(name: string, month: string) {
		const a = await account(name);
		await addCard(a.id);
		stripe.settings.decline.add(a.id);
		await storeAllMonth(a.id, month, 30, 40);
		const [y, m] = month.split('-').map(Number);
		env.clock.now = new Date(Date.UTC(y, m, 2, 3));
		await billing.billLastMonth();
		env.clock.now = new Date();
		const [bill] = await invoicesOf(a.id);
		expect(bill.status).toBe('open');
		return { a, bill, stripeId: bill.stripeInvoiceId! };
	}

	it('records failures and payments, and ignores older events arriving late', async () => {
		const { a, stripeId } = await sentBill('Events', '2031-11');
		const inv = {
			id: stripeId,
			number: 'DB-1',
			hosted_invoice_url: 'https://pay.test/1',
			invoice_pdf: null
		};

		const failed = stripe.event('invoice.payment_failed', inv, 1_900_000_100);
		expect(await billing.handleEvent(failed)).toBe('updated');
		expect((await env.data.forPhotographer(a.id).billing.unpaid())[0]).toMatchObject({
			status: 'failed',
			hostedUrl: 'https://pay.test/1'
		});

		const paid = stripe.event('invoice.paid', inv, 1_900_000_300);
		expect(await billing.handleEvent(paid)).toBe('updated');
		// The failure from before the payment, delivered again late, changes nothing.
		const late = stripe.event('invoice.payment_action_required', inv, 1_900_000_200);
		expect(await billing.handleEvent(late)).toBe('ignored');
		// A same-second failure cannot undo a payment either.
		const same = stripe.event('invoice.payment_failed', inv, 1_900_000_300);
		expect(await billing.handleEvent(same)).toBe('ignored');
		expect((await invoicesOf(a.id))[0].status).toBe('paid');
		expect(await env.data.forPhotographer(a.id).billing.unpaid()).toEqual([]);
	});

	it('ignores invoices and customers that are not ours', async () => {
		const unknown = stripe.event('invoice.paid', { id: 'in_not_ours', number: null });
		expect(await billing.handleEvent(unknown)).toBe('ignored');
		const session = stripe.event('checkout.session.completed', {
			id: 'cs_x',
			mode: 'setup',
			customer: 'cus_not_ours'
		});
		expect(await billing.handleEvent(session)).toBe('ignored');
		const payment = stripe.event('checkout.session.completed', { id: 'cs_y', mode: 'payment' });
		expect(await billing.handleEvent(payment)).toBe('ignored');
		expect(await billing.handleEvent(stripe.event('customer.created', {}))).toBe('ignored');
	});

	it('saves the card when Checkout finishes, even without the redirect', async () => {
		const a = await account('Webhook card');
		const url = await billing.startCardSetup(a.id);
		const { sessionId, card } = stripe.completeSession(url, '4444');
		const customerId = (await env.data.forPhotographer(a.id).billing.customer()).stripeCustomerId;
		const event = stripe.event('checkout.session.completed', {
			id: sessionId,
			mode: 'setup',
			customer: customerId
		});
		expect(await billing.handleEvent(event)).toBe('card saved');
		expect((await env.data.forPhotographer(a.id).billing.customer()).paymentMethodId).toBe(
			card.paymentMethodId
		);
	});

	it('records each event ID once', async () => {
		const events = env.data.stripeEvents;
		const id = `evt_${newId()}`;
		expect(await events.seen(id)).toBe(false);
		await events.record(id, 'invoice.paid');
		await events.record(id, 'invoice.paid');
		expect(await events.seen(id)).toBe(true);
	});
});

describe('billing switched off', () => {
	it('refuses card setup and sends nothing', async () => {
		const off = createStripeBilling({ data: env.data, gateway: null, origin: 'https://x.test' });
		const a = await account('Off');
		await expect(off.startCardSetup(a.id)).rejects.toMatchObject({ code: 'billing_off' });
		expect(await off.sendPending()).toEqual({ sent: 0, failed: 0 });
	});
});

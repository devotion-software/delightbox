import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { InvalidInputError } from './data/errors.ts';
import { photographer, sellerAccount, user } from './data/schema.ts';
import { makeAccount, testDataLayer } from './data/test-fixtures.ts';
import { newId } from './ids.ts';
import { createFakeSeller } from './seller-fake.ts';
import { ConnectOffError, createSelling } from './selling.ts';

// Selling (step 26): payment settings, connecting the photographer's own Stripe account, its
// status from Stripe (events only trigger a fresh read), Disconnect, and that one photographer
// cannot see or change another's.

const env = testDataLayer();
afterAll(() => env.pool.end());

let stripe: ReturnType<typeof createFakeSeller>;
let selling: ReturnType<typeof createSelling>;

beforeEach(() => {
	env.clock.now = new Date('2031-05-01T09:00:00Z');
	stripe = createFakeSeller();
	selling = createSelling({
		data: env.data,
		gateway: stripe.gateway,
		origin: 'https://delightbox.test',
		now: () => env.clock.now
	});
});

async function seller(name: string) {
	const a = await makeAccount(env, name);
	const userId = newId();
	const now = new Date();
	await env.db
		.insert(user)
		.values({ id: userId, name, email: `${userId}@selling.test`, createdAt: now, updatedAt: now });
	await env.db.update(photographer).set({ userId }).where(eq(photographer.id, a.id));
	return { ...a, email: `${userId}@selling.test` };
}

/** Connects and returns the Stripe account the fake made. */
async function connect(id: string) {
	const url = await selling.startConnect(id);
	return url.split('/').pop()!;
}

describe('payment settings', () => {
	it('starts with online payment on and no account, which blocks selling', async () => {
		const a = await seller('Settings new');
		const view = await selling.view(a.id);
		expect(view).toMatchObject({
			onlinePayment: true,
			paymentInstructions: '',
			account: null,
			connectAvailable: true,
			block: 'connect_stripe'
		});
	});

	it('with online payment off, needs instructions, then can sell', async () => {
		const a = await seller('Settings off');
		const mine = env.data.forPhotographer(a.id).selling;
		await mine.update({ onlinePayment: false });
		expect((await selling.view(a.id)).block).toBe('instructions_needed');
		await mine.update({ paymentInstructions: '  Bank transfer to 12-34-56  ' });
		const view = await selling.view(a.id);
		expect(view.paymentInstructions).toBe('Bank transfer to 12-34-56');
		expect(view.block).toBeNull();
		// Clearing them stores nothing and blocks again.
		await mine.update({ paymentInstructions: '   ' });
		expect((await selling.view(a.id)).block).toBe('instructions_needed');
	});

	it('refuses long instructions and unknown fields', async () => {
		const a = await seller('Settings bad');
		const mine = env.data.forPhotographer(a.id).selling;
		await expect(mine.update({ paymentInstructions: 'x'.repeat(2001) })).rejects.toBeInstanceOf(
			InvalidInputError
		);
		await expect(
			mine.update({ onlinePayment: true, colour: 'red' } as never)
		).rejects.toBeInstanceOf(InvalidInputError);
	});

	it('while Connect is off, online payment is blocked and connecting refuses', async () => {
		const a = await seller('Settings connect off');
		const off = createSelling({ data: env.data, gateway: null, origin: 'https://delightbox.test' });
		expect((await off.view(a.id)).block).toBe('connect_unavailable');
		await expect(off.startConnect(a.id)).rejects.toBeInstanceOf(ConnectOffError);
		// Refreshing does nothing rather than fail.
		await expect(off.refreshStatus(a.id)).resolves.toBeUndefined();
	});
});

describe('connecting Stripe', () => {
	it('makes one account with the photographer’s details and a single-use sign-up link', async () => {
		const a = await seller('Connect one');
		const url = await selling.startConnect(a.id);
		expect(url).toMatch(/^https:\/\/connect\.stripe\.test\/setup\/acct_/);
		const accountId = url.split('/').pop()!;
		expect(stripe.accounts.get(accountId)).toMatchObject({ photographerId: a.id, email: a.email });
		expect(stripe.links.at(-1)).toEqual({
			accountId,
			refreshUrl: 'https://delightbox.test/account/selling?stripe=retry',
			returnUrl: 'https://delightbox.test/account/selling?stripe=back'
		});
		// Asking again (Continue on Stripe) reuses the account.
		await selling.startConnect(a.id);
		expect(stripe.accounts.size).toBe(1);
		expect((await selling.view(a.id)).account).toMatchObject({
			status: 'details_needed',
			detailsDue: true
		});
		expect((await selling.view(a.id)).block).toBe('stripe_details');
	});

	it('two clicks at once still make one account', async () => {
		const a = await seller('Connect twice');
		await Promise.all([selling.startConnect(a.id), selling.startConnect(a.id)]);
		expect(stripe.accounts.size).toBe(1);
	});

	it('back from Stripe, reads the status at once', async () => {
		const a = await seller('Connect back');
		const accountId = await connect(a.id);
		stripe.set(accountId, { status: 'active', detailsDue: false });
		await selling.refreshStatus(a.id);
		const view = await selling.view(a.id);
		expect(view.account).toMatchObject({ status: 'active', detailsDue: false });
		expect(view.block).toBeNull();
	});

	it('an account cannot be saved for a second photographer', async () => {
		const a = await seller('Connect owner');
		const b = await seller('Connect thief');
		const accountId = await connect(a.id);
		await expect(env.data.forPhotographer(b.id).selling.saveAccount(accountId)).rejects.toThrow();
		expect((await selling.view(b.id)).account).toBeNull();
	});
});

describe('account events', () => {
	it('read the account again; a duplicate or stale event changes nothing', async () => {
		const a = await seller('Events');
		const accountId = await connect(a.id);
		const event = { eventId: 'evt_1', type: 'v2.core.account.updated', accountId };

		stripe.set(accountId, { status: 'pending', detailsDue: false });
		expect(await selling.handleAccountEvent(event)).toBe('updated');
		expect((await selling.view(a.id)).account?.status).toBe('pending');

		stripe.set(accountId, { status: 'active' });
		env.clock.now = new Date('2031-05-01T09:05:00Z');
		await selling.handleAccountEvent({ ...event, eventId: 'evt_2' });
		expect((await selling.view(a.id)).account?.status).toBe('active');

		// A reading taken earlier than the stored one is not applied.
		stripe.set(accountId, { status: 'restricted' });
		env.clock.now = new Date('2031-05-01T09:01:00Z');
		await selling.handleAccountEvent({ ...event, eventId: 'evt_3' });
		expect((await selling.view(a.id)).account?.status).toBe('active');

		env.clock.now = new Date('2031-05-01T09:10:00Z');
		await selling.handleAccountEvent({ ...event, eventId: 'evt_4' });
		const view = await selling.view(a.id);
		expect(view.account?.status).toBe('restricted');
		expect(view.block).toBe('stripe_restricted');
	});

	it('ignore accounts we do not know and events without an account', async () => {
		expect(
			await selling.handleAccountEvent({ eventId: 'e', type: 'x', accountId: 'acct_unknown' })
		).toBe('ignored');
		expect(await selling.handleAccountEvent({ eventId: 'e', type: 'x', accountId: null })).toBe(
			'ignored'
		);
	});

	it('a closed account is forgotten', async () => {
		const a = await seller('Events closed');
		const accountId = await connect(a.id);
		stripe.set(accountId, { closed: true });
		expect(
			await selling.handleAccountEvent({
				eventId: 'evt_c',
				type: 'v2.core.account.closed',
				accountId
			})
		).toBe('forgotten');
		expect((await selling.view(a.id)).account).toBeNull();
	});
});

describe('disconnecting', () => {
	it('forgets the account; its later events are ignored; connecting again works', async () => {
		const a = await seller('Disconnect');
		const accountId = await connect(a.id);
		await selling.disconnect(a.id);
		expect((await selling.view(a.id)).account).toBeNull();
		const rows = await env.db
			.select()
			.from(sellerAccount)
			.where(eq(sellerAccount.stripeAccountId, accountId));
		expect(rows).toHaveLength(0);
		expect(await selling.handleAccountEvent({ eventId: 'evt_d', type: 'x', accountId })).toBe(
			'ignored'
		);
		await selling.startConnect(a.id);
		expect((await selling.view(a.id)).account).not.toBeNull();
	});
});

describe('tenancy', () => {
	it('one photographer cannot read or change another’s selling settings or account', async () => {
		const a = await seller('Tenancy A');
		const b = await seller('Tenancy B');
		const accountId = await connect(a.id);
		await env.data.forPhotographer(a.id).selling.update({ paymentInstructions: 'A only' });

		const bSees = await env.data.forPhotographer(b.id).selling.settings();
		expect(bSees.account).toBeNull();
		expect(bSees.paymentInstructions).toBe('');

		// B setting a status or disconnecting does not touch A's account.
		await env.data
			.forPhotographer(b.id)
			.selling.setStatus(accountId, { status: 'restricted', detailsDue: true }, new Date());
		await env.data.forPhotographer(b.id).selling.forgetAccount();
		const aSees = await env.data.forPhotographer(a.id).selling.settings();
		expect(aSees.account).toMatchObject({ stripeAccountId: accountId, status: 'details_needed' });
		expect(aSees.paymentInstructions).toBe('A only');
	});
});

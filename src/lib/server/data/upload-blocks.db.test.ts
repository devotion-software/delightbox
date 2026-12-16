import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { GB } from '../../billing.ts';
import { ConflictError, InvalidInputError } from './errors.ts';
import { invoice, photo } from './schema.ts';
import { makeAccount, testDataLayer, uploadInput } from './test-fixtures.ts';

// Upload blocks (step 23): the spending cap, a card past 1 GB, and unpaid bills stop new
// uploads when they start. Resuming is never stopped.

const env = testDataLayer();
afterAll(() => env.pool.end());

/** Sets one finished photo's size so everything stored (uploads in progress too) is `total`. */
async function storeExactly(a: Awaited<ReturnType<typeof makeAccount>>, total: number) {
	const [{ bytes }] = await env.db
		.select({ bytes: sql<number>`sum(${photo.originalBytes})`.mapWith(Number) })
		.from(photo)
		.where(eq(photo.photographerId, a.id));
	const [first] = await env.db.select().from(photo).where(eq(photo.id, a.photoIds[0]));
	await env.db
		.update(photo)
		.set({ originalBytes: first.originalBytes + (total - bytes) })
		.where(eq(photo.id, first.id));
}

const refusal = (p: Promise<unknown>) =>
	p.then(
		() => null,
		(e: unknown) => (e instanceof ConflictError ? e.code : e)
	);

describe('spending cap', () => {
	it('refuses an upload that would take the monthly bill over the limit', async () => {
		const a = await makeAccount(env, 'Capped');
		// 21.09 GB costs £1.00 (100.45p); 20 MB more makes it 100.55p, which rounds to £1.01.
		await storeExactly(a, 21.09 * GB);
		await a.me.billing.setSpendCap(100);
		expect(await a.me.billing.spendCap()).toBe(100);
		expect(await refusal(a.me.uploads.start(a.albumId, uploadInput('over.jpg')))).toBe(
			'spending_cap'
		);
		expect(await a.me.billing.uploadBlock(20_000_000, { cardRequired: false })).toMatchObject({
			code: 'spending_cap',
			billPence: 101
		});
		// A smaller file still fits.
		const small = uploadInput('small.jpg', { originalBytes: 1_000_000, fingerprint: 'small' });
		expect((await a.me.uploads.start(a.albumId, small)).resumed).toBe(false);
		// Raising or removing the limit lets uploads through again.
		await a.me.billing.setSpendCap(null);
		expect((await a.me.uploads.start(a.albumId, uploadInput('over.jpg'))).resumed).toBe(false);
	});

	it('never stops an upload carrying on', async () => {
		const a = await makeAccount(env, 'Resuming');
		const started = await a.me.uploads.start(a.albumId, uploadInput('carry-on.jpg'));
		expect(started.resumed).toBe(false);
		await storeExactly(a, 500 * GB);
		await a.me.billing.setSpendCap(100);
		const again = await a.me.uploads.start(a.albumId, uploadInput('carry-on.jpg'));
		expect(again).toMatchObject({ resumed: true, photo: { id: started.photo.id } });
	});

	it('checks files started at the same moment one after another', async () => {
		const a = await makeAccount(env, 'Racing');
		// Room for exactly one more 20 MB file under £1.00.
		await storeExactly(a, 21.09 * GB - 20_000_000);
		await a.me.billing.setSpendCap(100);
		const results = await Promise.all(
			['one.jpg', 'two.jpg', 'three.jpg'].map((f) =>
				refusal(a.me.uploads.start(a.albumId, uploadInput(f, { fingerprint: f })))
			)
		);
		expect(results.filter((r) => r === null)).toHaveLength(1);
		expect(results.filter((r) => r === 'spending_cap')).toHaveLength(2);
	});

	it('accepts only whole pence from £1', async () => {
		const a = await makeAccount(env, 'Limits');
		for (const bad of [0, 99, 150.5, -100, 10_000_001])
			await expect(a.me.billing.setSpendCap(bad)).rejects.toBeInstanceOf(InvalidInputError);
		await a.me.billing.setSpendCap(100);
		await a.me.billing.setSpendCap(10_000_000);
		expect(await a.me.billing.spendCap()).toBe(10_000_000);
	});
});

describe('card and unpaid bills', () => {
	it('asks for a card past 1 GB only when card payments are on', async () => {
		const a = await makeAccount(env, 'Cardless');
		await storeExactly(a, GB - 10_000_000);
		const on = { cardRequired: true };
		expect(await refusal(a.me.uploads.start(a.albumId, uploadInput('big.jpg'), on))).toBe(
			'card_needed'
		);
		const tiny = uploadInput('tiny.jpg', { originalBytes: 1_000_000, fingerprint: 'tiny' });
		expect((await a.me.uploads.start(a.albumId, tiny, on)).resumed).toBe(false);
		// Payments off: no card is asked for.
		expect((await a.me.uploads.start(a.albumId, uploadInput('big.jpg'))).resumed).toBe(false);

		await a.me.billing.saveCustomer(`cus_blocks_${a.id}`);
		await a.me.billing.saveCard({
			paymentMethodId: `pm_blocks_${a.id}`,
			brand: 'visa',
			last4: '4242',
			expMonth: 1,
			expYear: 2030
		});
		const more = uploadInput('more.jpg', { fingerprint: 'more' });
		expect((await a.me.uploads.start(a.albumId, more, on)).resumed).toBe(false);
	});

	it('pauses new uploads while a bill is unpaid', async () => {
		const a = await makeAccount(env, 'Overdue');
		await env.data.stripeRecords.recordBill({
			photographerId: a.id,
			month: '2032-01',
			averageBytes: 40 * GB,
			amountPence: 195
		});
		await env.db
			.update(invoice)
			.set({ status: 'action_required' })
			.where(eq(invoice.photographerId, a.id));
		expect(await refusal(a.me.uploads.start(a.albumId, uploadInput('late.jpg')))).toBe(
			'payment_overdue'
		);
		await env.db.update(invoice).set({ status: 'paid' }).where(eq(invoice.photographerId, a.id));
		expect((await a.me.uploads.start(a.albumId, uploadInput('late.jpg'))).resumed).toBe(false);
	});
});

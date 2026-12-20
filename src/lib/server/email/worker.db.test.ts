import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { OutboxMessage } from '../data/email-outbox.ts';
import { clearSystemTables, testDataLayer } from '../data/test-fixtures.ts';
import { DEFAULT_QUOTA, type QuotaLimits } from './quota.ts';
import type { EmailSender, OutgoingEmail, SendResult } from './types.ts';
import { MAX_ATTEMPTS, createEmailWorker } from './worker.ts';

const env = testDataLayer();
afterAll(() => env.pool.end());
beforeEach(async () => {
	await clearSystemTables(env.db);
	env.clock.now = new Date('2026-12-15T10:00:00Z');
});

const outbox = env.data.emailOutbox;

/** Records what it was asked to send; replies with scripted results. */
function fakeSender(
	script: (e: OutgoingEmail, n: number) => SendResult = () => ({ ok: true, providerId: 'p' })
) {
	const sent: OutgoingEmail[] = [];
	const sender: EmailSender = {
		name: 'fake',
		send(e) {
			sent.push(e);
			return Promise.resolve(script(e, sent.length));
		}
	};
	return { sender, sent };
}

const worker = (sender: EmailSender, quota: QuotaLimits = DEFAULT_QUOTA) =>
	createEmailWorker({
		outbox,
		sender,
		from: 'Delightbox <hello@example.com>',
		quota,
		now: () => env.clock.now,
		log: () => {}
	});

const message = (over: Partial<OutboxMessage> = {}): OutboxMessage => ({
	kind: 'test',
	priority: 1,
	to: 'client@example.com',
	subject: 'Hello',
	html: '<p>Hello</p>',
	text: 'Hello',
	...over
});

const advance = (ms: number) => (env.clock.now = new Date(env.clock.now.getTime() + ms));

describe('email worker', () => {
	it('sends queued email, using the outbox ID as the idempotency key', async () => {
		const { sender, sent } = fakeSender();
		const id = await outbox.enqueue(message());
		await worker(sender).runOnce();
		expect(sent).toHaveLength(1);
		expect(sent[0]).toMatchObject({
			to: 'client@example.com',
			idempotencyKey: id,
			from: 'Delightbox <hello@example.com>'
		});
		expect(await outbox.get(id)).toMatchObject({ status: 'sent', providerId: 'p', attempts: 1 });
	});

	it('sends sign-in codes before everything else', async () => {
		const { sender, sent } = fakeSender();
		await outbox.enqueue(message({ to: 'normal@example.com' }));
		await outbox.enqueue(message({ to: 'code@example.com', priority: 0 }));
		await worker(sender, { ...DEFAULT_QUOTA, daily: 21, dailyReserve: 20 }).runOnce();
		expect(sent.map((e) => e.to)).toEqual(['code@example.com', 'normal@example.com']);
	});

	it('wipes the body of an email carrying a secret once sent, keeping others', async () => {
		const { sender } = fakeSender();
		const secret = await outbox.enqueue(
			message({ priority: 0, wipeAt: new Date('2026-12-15T10:10:00Z') })
		);
		const plain = await outbox.enqueue(message());
		await worker(sender).runOnce();
		expect(await outbox.get(secret)).toMatchObject({
			status: 'sent',
			html: null,
			text: null,
			subject: '(removed: it contained a code)'
		});
		expect(await outbox.get(plain)).toMatchObject({
			status: 'sent',
			html: '<p>Hello</p>',
			subject: message().subject
		});
	});

	it('fails and wipes an unsent secret once it expires', async () => {
		const id = await outbox.enqueue(
			message({ priority: 0, wipeAt: new Date('2026-12-15T10:10:00Z') })
		);
		advance(11 * 60_000);
		await worker(fakeSender().sender).runOnce();
		expect(await outbox.get(id)).toMatchObject({
			status: 'failed',
			html: null,
			text: null,
			subject: '(removed: it contained a code)'
		});
	});

	it('keeps 20 a day for sign-in codes, and holds other email until midnight UTC', async () => {
		const { sender, sent } = fakeSender();
		const w = worker(sender, { ...DEFAULT_QUOTA, daily: 25, dailyReserve: 20 });
		const normal = await Promise.all(Array.from({ length: 8 }, () => outbox.enqueue(message())));
		await w.runOnce();
		expect(sent).toHaveLength(5); // 25 - 20 reserved

		const held = (await Promise.all(normal.map((id) => outbox.get(id)))).filter(
			(r) => r?.status === 'queued'
		);
		expect(held).toHaveLength(3);
		for (const r of held) expect(r?.nextAttemptAt.toISOString()).toBe('2026-12-16T00:00:00.000Z');

		const code = await outbox.enqueue(message({ priority: 0 }));
		await w.runOnce();
		expect((await outbox.get(code))?.status).toBe('sent'); // the reserve is still open

		env.clock.now = new Date('2026-12-16T00:00:01Z');
		await w.runOnce();
		expect(sent).toHaveLength(9); // the 3 held emails went after the reset
	});

	it('uses the monthly reset when the monthly allowance is what ran out', async () => {
		const { sender } = fakeSender();
		const w = worker(sender, { daily: 0, monthly: 3, dailyReserve: 0, monthlyReserve: 2 });
		const ids = [await outbox.enqueue(message()), await outbox.enqueue(message())];
		await w.runOnce();
		const held = (await Promise.all(ids.map((id) => outbox.get(id)))).filter(
			(r) => r?.status === 'queued'
		);
		expect(held).toHaveLength(1);
		expect(held[0]?.nextAttemptAt.toISOString()).toBe('2027-01-01T00:00:00.000Z');
	});

	it('retries temporary errors with growing waits, then gives up', async () => {
		const { sender, sent } = fakeSender(() => ({ ok: false, kind: 'retry', message: 'busy' }));
		const w = worker(sender);
		const id = await outbox.enqueue(message());
		const waits: number[] = [];
		for (let i = 0; i < MAX_ATTEMPTS; i++) {
			const before = env.clock.now.getTime();
			await w.runOnce();
			const row = await outbox.get(id);
			if (row?.status === 'queued') {
				waits.push(row.nextAttemptAt.getTime() - before);
				env.clock.now = row.nextAttemptAt;
			}
		}
		expect(waits).toEqual([30_000, 60_000, 120_000, 240_000, 480_000]);
		expect(sent).toHaveLength(MAX_ATTEMPTS);
		expect(await outbox.get(id)).toMatchObject({ status: 'failed', lastError: 'busy' });
	});

	it("honours the provider's retry-after when it is longer", async () => {
		const { sender } = fakeSender(() => ({
			ok: false,
			kind: 'retry',
			message: 'slow down',
			retryAfterSeconds: 90
		}));
		const id = await outbox.enqueue(message());
		await worker(sender).runOnce();
		const row = await outbox.get(id);
		expect(row.nextAttemptAt.getTime() - env.clock.now.getTime()).toBe(90_000);
	});

	it('fails a permanent error at once', async () => {
		const { sender, sent } = fakeSender(() => ({
			ok: false,
			kind: 'permanent',
			message: 'bad address'
		}));
		const id = await outbox.enqueue(message());
		await worker(sender).runOnce();
		expect(sent).toHaveLength(1);
		expect(await outbox.get(id)).toMatchObject({ status: 'failed', lastError: 'bad address' });
	});

	it("waits for the reset on Resend's quota error, without using up an attempt", async () => {
		const { sender } = fakeSender(() => ({
			ok: false,
			kind: 'daily_quota',
			message: 'daily_quota_exceeded'
		}));
		const id = await outbox.enqueue(message());
		await worker(sender).runOnce();
		expect(await outbox.get(id)).toMatchObject({ status: 'queued', attempts: 0 });
		expect((await outbox.get(id))?.nextAttemptAt.toISOString()).toBe('2026-12-16T00:00:00.000Z');
	});

	it('never sends the same email twice when two workers run at once', async () => {
		const { sender, sent } = fakeSender();
		await Promise.all(Array.from({ length: 30 }, () => outbox.enqueue(message())));
		const a = worker(sender);
		const b = worker(sender);
		for (let i = 0; i < 4; i++) await Promise.all([a.runOnce(), b.runOnce()]);
		const keys = sent.map((e) => e.idempotencyKey);
		expect(keys).toHaveLength(30);
		expect(new Set(keys).size).toBe(30);
	});

	it('picks up an email left in "sending" by a crashed worker after its lock expires', async () => {
		const id = await outbox.enqueue(message());
		await outbox.claim({ priority: 1, limit: 1, lockMs: 60_000 }); // claimed, never finished
		const { sender, sent } = fakeSender();
		await worker(sender).runOnce();
		expect(sent).toHaveLength(0);
		advance(61_000);
		await worker(sender).runOnce();
		expect(sent.map((e) => e.idempotencyKey)).toEqual([id]); // same key: Resend will not duplicate
	});

	it('deliverNow sends one urgent email straight away', async () => {
		const { sender, sent } = fakeSender();
		await outbox.enqueue(message({ priority: 0, to: 'other@example.com' }));
		const id = await outbox.enqueue(message({ priority: 0, to: 'me@example.com' }));
		await worker(sender).deliverNow(id);
		expect(sent.map((e) => e.to)).toEqual(['me@example.com']);
	});
});

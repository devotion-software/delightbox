import type { DataLayer } from '../data/layer.ts';
import { budget, nextReset, nextUtcMidnight, nextUtcMonth, type QuotaLimits } from './quota.ts';
import type { EmailSender } from './types.ts';

type Outbox = DataLayer['emailOutbox'];
type Claimed = Awaited<ReturnType<Outbox['claim']>>[number];

export const MAX_ATTEMPTS = 6;
const LOCK_MS = 60_000;
const BATCH = 10;

/** 30 s, 1 min, 2 min, 4 min, 8 min… capped at an hour. `attempts` counts this one. */
export const backoffMs = (attempts: number) => Math.min(30_000 * 2 ** (attempts - 1), 3_600_000);

export type EmailWorkerOptions = {
	outbox: Outbox;
	sender: EmailSender;
	from: string;
	quota: QuotaLimits;
	now: () => Date;
	log?: (message: string) => void;
	/** The worker itself failing (not one email): reported to Sentry (index.ts). */
	onError?: (error: unknown) => void;
};

/**
 * "North Light via Delightbox <hello@delightbox.app>" from the app's own From address. The
 * photographer's name is stripped of anything that could break the header.
 */
export function senderFor(appFrom: string, name: string) {
	const m = /^\s*"?(.*?)"?\s*<([^>]+)>\s*$/.exec(appFrom);
	const [appName, address] = m ? [m[1] || 'Delightbox', m[2]] : ['Delightbox', appFrom.trim()];
	const clean = name
		.replace(/[\r\n\t]/g, ' ')
		.replace(/["<>\\]/g, '')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 80);
	return clean ? `"${clean} via ${appName}" <${address}>` : appFrom;
}

export function createEmailWorker(o: EmailWorkerOptions) {
	const log = o.log ?? ((m: string) => console.log(`[email] ${m}`));

	async function deliver(job: Claimed) {
		const token = job.claimToken;
		if (job.html === null || job.text === null) {
			await o.outbox.markFailed(job.id, token, 'Body was wiped before sending');
			return;
		}
		const result = await o.sender.send({
			from: job.fromName ? senderFor(o.from, job.fromName) : o.from,
			...(job.replyTo ? { replyTo: job.replyTo } : {}),
			to: job.toAddress,
			subject: job.subject,
			html: job.html,
			text: job.text,
			idempotencyKey: job.id
		});
		const now = o.now();
		if (result.ok) {
			await o.outbox.markSent(job.id, token, result.providerId);
		} else if (result.kind === 'daily_quota') {
			await o.outbox.defer(job.id, token, nextUtcMidnight(now), result.message);
		} else if (result.kind === 'monthly_quota') {
			await o.outbox.defer(job.id, token, nextUtcMonth(now), result.message);
		} else if (result.kind === 'retry' && job.attempts < MAX_ATTEMPTS) {
			const wait = Math.max(backoffMs(job.attempts), (result.retryAfterSeconds ?? 0) * 1000);
			await o.outbox.markRetry(job.id, token, new Date(now.getTime() + wait), result.message);
		} else {
			await o.outbox.markFailed(job.id, token, result.message);
			log(`failed ${job.kind} ${job.id}: ${result.message}`);
		}
	}

	async function runOnce() {
		await o.outbox.tidy();
		const sent = await o.outbox.sentCounts();
		const room = budget(sent, o.quota);

		const urgent = await o.outbox.claim({
			priority: 0,
			limit: Math.min(BATCH, room.urgent),
			lockMs: LOCK_MS
		});
		for (const job of urgent) await deliver(job);

		if (room.normal > 0) {
			const normal = await o.outbox.claim({
				priority: 1,
				limit: Math.min(BATCH, room.normal),
				lockMs: LOCK_MS
			});
			for (const job of normal) await deliver(job);
		}

		// If the allowance for other email is now used up, mark what is still waiting as held
		// until the reset, so photographers see when it will go.
		const after = await o.outbox.sentCounts();
		if (budget(after, o.quota).normal <= 0) {
			await o.outbox.deferDue(
				1,
				nextReset(after, o.quota, o.now()),
				'Email limit reached: sends after the reset'
			);
		}
		return { urgent: urgent.length };
	}

	/** Try to send one urgent email immediately (sign-in codes); the loop is the fallback. */
	async function deliverNow(id: string) {
		const room = budget(await o.outbox.sentCounts(), o.quota);
		if (room.urgent <= 0) return;
		const [job] = await o.outbox.claim({ priority: 0, limit: 1, lockMs: LOCK_MS, id });
		if (job) await deliver(job);
	}

	let timer: ReturnType<typeof setTimeout> | undefined;
	let running: Promise<unknown> | undefined;
	let stopped = true;

	async function tick(intervalMs: number) {
		try {
			running = runOnce();
			await running;
		} catch (error) {
			const cause = (error as { cause?: Error }).cause;
			log(`worker error: ${String(error)}${cause ? ` (cause: ${cause.message})` : ''}`);
			o.onError?.(error);
		} finally {
			running = undefined;
			if (!stopped) timer = setTimeout(() => void tick(intervalMs), intervalMs);
		}
	}

	return {
		runOnce,
		deliverNow,
		start(intervalMs = 5_000) {
			if (!stopped) return;
			stopped = false;
			log(`worker started, sending with ${o.sender.name}`);
			timer = setTimeout(() => void tick(intervalMs), 0);
		},
		/** Waits for the current pass to finish. Claimed-but-unsent emails are retried later. */
		async stop() {
			stopped = true;
			if (timer) clearTimeout(timer);
			await running;
		}
	};
}

export type EmailWorker = ReturnType<typeof createEmailWorker>;

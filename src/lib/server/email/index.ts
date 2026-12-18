import {
	EMAIL_DAILY_LIMIT,
	EMAIL_FROM,
	EMAIL_MONTHLY_LIMIT,
	MAILPIT_URL,
	RESEND_API_KEY
} from '$app/env/private';
import { emailOutbox } from '../data/index.ts';
import type { OutboxMessage } from '../data/email-outbox.ts';
import { mailpitSender } from './mailpit.ts';
import { DEFAULT_QUOTA } from './quota.ts';
import { resendSender } from './resend.ts';
import type { EmailSender } from './types.ts';
import { createEmailWorker } from './worker.ts';
import * as Sentry from '@sentry/sveltekit';
import { reportError } from '../report-error.ts';

function pickSender(): EmailSender | null {
	if (RESEND_API_KEY) return resendSender(RESEND_API_KEY);
	if (MAILPIT_URL) return mailpitSender(MAILPIT_URL);
	return null;
}

const sender = pickSender();

const worker = sender
	? createEmailWorker({
			outbox: emailOutbox,
			sender,
			from: EMAIL_FROM,
			quota: { ...DEFAULT_QUOTA, daily: EMAIL_DAILY_LIMIT, monthly: EMAIL_MONTHLY_LIMIT },
			now: () => new Date(),
			// Logged by the worker already; this sends it to Sentry too.
			onError: (error) =>
				Sentry.withScope((scope) => {
					scope.setTag('source', 'email');
					Sentry.captureException(error);
				})
		})
	: null;

/**
 * Queue an email. Priority 0 (sign-in codes) is also tried immediately, without waiting for
 * the provider, so a request takes the same time whether or not an email goes out. Never
 * throws for a delivery problem: the email stays queued and the worker retries it.
 */
export async function sendEmail(message: OutboxMessage): Promise<string> {
	const id = await emailOutbox.enqueue(message);
	if (message.priority === 0 && worker) {
		worker.deliverNow(id).catch((error: unknown) => {
			reportError(error, { source: 'email', doing: 'immediate send (worker will retry)' });
		});
	}
	return id;
}

export function startEmailWorker() {
	if (!worker) {
		console.warn('[email] No RESEND_API_KEY or MAILPIT_URL: emails are queued but not sent');
		return;
	}
	worker.start();
}

export const stopEmailWorker = () => worker?.stop();

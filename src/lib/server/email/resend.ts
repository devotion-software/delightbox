import { Resend } from 'resend';
import type { EmailSender, SendResult } from './types.ts';

const RETRYABLE = new Set([
	'rate_limit_exceeded',
	'concurrent_idempotent_requests',
	'application_error',
	'internal_server_error'
]);

/** Sends through Resend. The SDK returns errors rather than throwing them. */
export function resendSender(apiKey: string): EmailSender {
	const resend = new Resend(apiKey);
	return {
		name: 'resend',
		async send(email): Promise<SendResult> {
			let response: Awaited<ReturnType<typeof resend.emails.send>>;
			try {
				response = await resend.emails.send(
					{
						from: email.from,
						to: email.to,
						...(email.replyTo ? { replyTo: email.replyTo } : {}),
						subject: email.subject,
						html: email.html,
						text: email.text
					},
					{ idempotencyKey: email.idempotencyKey }
				);
			} catch (error) {
				return { ok: false, kind: 'retry', message: `Network error: ${String(error)}` };
			}
			if (!response.error) return { ok: true, providerId: response.data.id };
			return mapResendError(response.error, response.headers);
		}
	};
}

export function mapResendError(
	error: { name: string; message: string; statusCode: number | null },
	headers: Record<string, string> | null
): SendResult {
	const message = `${error.name}: ${error.message}`;
	if (error.name === 'daily_quota_exceeded') return { ok: false, kind: 'daily_quota', message };
	if (error.name === 'monthly_quota_exceeded') return { ok: false, kind: 'monthly_quota', message };
	if (RETRYABLE.has(error.name) || error.statusCode === null || error.statusCode >= 500) {
		const retryAfter = Number(headers?.['retry-after']);
		return {
			ok: false,
			kind: 'retry',
			message,
			...(Number.isFinite(retryAfter) && retryAfter > 0 ? { retryAfterSeconds: retryAfter } : {})
		};
	}
	return { ok: false, kind: 'permanent', message };
}

import type { EmailSender, SendResult } from './types.ts';

/** Development: delivers to the local Mailpit container (docker-compose.yml). */
export function mailpitSender(baseUrl: string): EmailSender {
	return {
		name: 'mailpit',
		async send(email): Promise<SendResult> {
			const from = parseAddress(email.from);
			let res: Response;
			try {
				res = await fetch(new URL('/api/v1/send', baseUrl), {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({
						From: from,
						To: [{ Email: email.to }],
						...(email.replyTo ? { ReplyTo: [{ Email: email.replyTo }] } : {}),
						Subject: email.subject,
						HTML: email.html,
						Text: email.text,
						Headers: { 'X-Idempotency-Key': email.idempotencyKey }
					})
				});
			} catch (error) {
				return { ok: false, kind: 'retry', message: `Mailpit unreachable: ${String(error)}` };
			}
			if (res.ok) {
				const body = (await res.json()) as { ID: string };
				return { ok: true, providerId: `mailpit:${body.ID}` };
			}
			const message = `Mailpit ${res.status}: ${(await res.text()).slice(0, 200)}`;
			return res.status >= 500
				? { ok: false, kind: 'retry', message }
				: { ok: false, kind: 'permanent', message };
		}
	};
}

/** "Name <email>" or "email". */
export function parseAddress(value: string): { Email: string; Name?: string } {
	const m = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(value);
	return m
		? { Email: m[2], ...(m[1] ? { Name: m[1].replace(/^"|"$/g, '') } : {}) }
		: { Email: value.trim() };
}

export type OutgoingEmail = {
	from: string;
	to: string;
	replyTo?: string;
	subject: string;
	html: string;
	text: string;
	/** Same key = same email: the provider will not send it twice (Resend keeps keys 24 h). */
	idempotencyKey: string;
};

export type SendResult =
	| { ok: true; providerId: string }
	| { ok: false; kind: 'retry'; message: string; retryAfterSeconds?: number }
	| { ok: false; kind: 'daily_quota' | 'monthly_quota' | 'permanent'; message: string };

export interface EmailSender {
	readonly name: string;
	send(email: OutgoingEmail): Promise<SendResult>;
}

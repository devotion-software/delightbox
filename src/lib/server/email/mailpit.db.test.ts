import { describe, expect, it } from 'vitest';
import { newId } from '../ids.ts';
import { mailpitSender } from './mailpit.ts';

// Real delivery to the Mailpit container (npm run db:up). Run with the database tests
// because both need Docker.
const url = process.env.MAILPIT_URL ?? 'http://localhost:8030';

describe('Mailpit sender', () => {
	it('delivers a message that Mailpit then holds', async () => {
		const subject = `Check ${newId()}`;
		const result = await mailpitSender(url).send({
			from: 'Delightbox <hello@example.com>',
			to: 'someone@example.com',
			subject,
			html: '<p>Hi</p>',
			text: 'Hi',
			idempotencyKey: 'k'
		});
		expect(result.ok).toBe(true);
		const search = await fetch(
			new URL(`/api/v1/search?query=${encodeURIComponent(`subject:"${subject}"`)}`, url)
		);
		const body = (await search.json()) as {
			messages: { Subject: string; From: { Address: string } }[];
		};
		expect(body.messages.map((m) => m.Subject)).toEqual([subject]);
		expect(body.messages[0].From.Address).toBe('hello@example.com');
	});

	it('asks for a retry when Mailpit is down', async () => {
		const result = await mailpitSender('http://127.0.0.1:9').send({
			from: 'a@b.co',
			to: 'c@d.co',
			subject: 's',
			html: 'h',
			text: 't',
			idempotencyKey: 'k'
		});
		expect(result).toMatchObject({ ok: false, kind: 'retry' });
	});
});

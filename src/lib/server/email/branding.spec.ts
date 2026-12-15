import { describe, expect, it } from 'vitest';
import { accessNote, fillWording, paragraphs, shootDateText } from '../../email/wording.ts';
import { galleryLinkEmail, type Brand } from './templates.ts';
import { senderFor } from './worker.ts';

const brand: Brand = { name: 'North <Light>', logo: null, colour: '#f2d16b' };
const values = { album: 'Ada & Grace', studio: 'North Light', date: '14 June 2026' };

describe('gallery email wording', () => {
	it('fills placeholders and leaves other braces alone', () => {
		expect(fillWording('{album} by {studio}, {date} {other}', values)).toBe(
			'Ada & Grace by North Light, 14 June 2026 {other}'
		);
	});

	it('splits paragraphs on blank lines', () => {
		expect(paragraphs('One\nstill one\n\n\n  Two  \r\n\r\nThree')).toEqual([
			'One\nstill one',
			'Two',
			'Three'
		]);
		expect(shootDateText('2026-06-14')).toBe('14 June 2026');
		expect(shootDateText(null)).toBe('');
	});

	it('tells clients how to get in, never with the secret', () => {
		expect(accessNote('share_link', 'X')).toBeNull();
		expect(accessNote('pin', 'X')).toContain('PIN X gives you');
		expect(accessNote('invite_emails', 'X')).toContain('code');
	});
});

describe('gallery email', () => {
	const email = galleryLinkEmail({
		brand,
		subject: 'Photos <b>ready</b>',
		message: 'Hi <script>alert(1)</script>\nline two\n\nBye',
		url: 'https://delightbox.app/north/ada-abcd1234?a=1&b=2',
		note: 'You will need the PIN.'
	});

	it('escapes everything the photographer typed', () => {
		expect(email.html).not.toContain('<script>');
		expect(email.html).toContain('Hi &lt;script&gt;alert(1)&lt;/script&gt;<br>line two');
		expect(email.html).toContain('Photos &lt;b&gt;ready&lt;/b&gt;');
		expect(email.html).toContain('North &lt;Light&gt;');
		expect(email.html).toContain('href="https://delightbox.app/north/ada-abcd1234?a=1&amp;b=2"');
	});

	it('draws the button in the brand colour with readable text', () => {
		expect(email.html).toContain('background:#f2d16b;color:#161616');
		const dark = galleryLinkEmail({
			brand: { ...brand, colour: '#123456' },
			subject: 's',
			message: 'm',
			url: 'u',
			note: null
		});
		expect(dark.html).toContain('background:#123456;color:#ffffff');
	});

	it('has a plain-text version with the link and note', () => {
		expect(email.text).toContain('Open gallery: https://delightbox.app/north/ada-abcd1234?a=1&b=2');
		expect(email.text).toContain('You will need the PIN.');
	});

	it('shows the logo, sized to fit, when there is one', () => {
		const withLogo = galleryLinkEmail({
			brand: { ...brand, logo: { url: 'https://x/brand/l.webp', width: 800, height: 400 } },
			subject: 's',
			message: 'm',
			url: 'u',
			note: null
		});
		expect(withLogo.html).toContain('<img src="https://x/brand/l.webp" width="128" height="64"');
	});
});

describe('sender name', () => {
	it('sends as the studio via the app, from the app address', () => {
		expect(senderFor('Delightbox <hello@delightbox.app>', 'North Light')).toBe(
			'"North Light via Delightbox" <hello@delightbox.app>'
		);
		expect(senderFor('hello@delightbox.app', 'A "B" <c>\r\nBcc: x')).toBe(
			'"A B c Bcc: x via Delightbox" <hello@delightbox.app>'
		);
		expect(senderFor('Delightbox <hello@delightbox.app>', ' \n ')).toBe(
			'Delightbox <hello@delightbox.app>'
		);
	});
});

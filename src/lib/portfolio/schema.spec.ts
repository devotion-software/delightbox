import { describe, expect, it } from 'vitest';
import { STARTING_POINTS } from '../design/starting-points.ts';
import { contactSchema, defaultPortfolio, portfolioSettingsSchema } from './schema.ts';

const contact = (
	c: Partial<Record<keyof ReturnType<typeof defaultPortfolio>['contact'], string>>
) => contactSchema.safeParse({ ...defaultPortfolio().contact, ...c }).success;

describe('portfolio settings', () => {
	it('every starting point makes valid settings', () => {
		for (const point of STARTING_POINTS)
			expect(portfolioSettingsSchema.parse(defaultPortfolio(point))).toEqual(
				defaultPortfolio(point)
			);
	});

	it('refuses anything that could reach CSS or HTML unchecked', () => {
		const base = defaultPortfolio();
		const bad = [
			{ ...base, colors: { ...base.colors, background: 'red;}body{display:none' } },
			{ ...base, fonts: { ...base.fonts, heading: 'Comic Sans' } },
			{ ...base, columns: 5 },
			{ ...base, coverShape: 'circle' },
			{ ...base, intro: 'x'.repeat(1001) },
			{ ...base, extra: true }
		];
		for (const b of bad) expect(portfolioSettingsSchema.safeParse(b).success).toBe(false);
	});

	it('contact links are checked values we build links from', () => {
		expect(contact({ email: 'hello@studio.example', phone: '+44 20 7946 0000' })).toBe(true);
		expect(contact({ website: 'https://studio.example/about' })).toBe(true);
		expect(contact({ instagram: 'harbour.light', facebook: 'harbourlight' })).toBe(true);
		expect(contact({ website: 'javascript:alert(1)' })).toBe(false);
		expect(contact({ website: 'http://studio.example' })).toBe(false);
		expect(contact({ instagram: '@harbour' })).toBe(false);
		expect(contact({ instagram: 'https://instagram.com/x' })).toBe(false);
		expect(contact({ email: 'not an email' })).toBe(false);
		expect(contact({ phone: 'call me' })).toBe(false);
	});
});

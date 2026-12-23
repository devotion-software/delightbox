import { describe, expect, it } from 'vitest';
import { LIMITS, normaliseEmail, tooManyRequests } from './limits.ts';

describe('limits', () => {
	it('limits every code request and guess', () => {
		expect(Object.keys(LIMITS).sort()).toEqual([
			'accountExport',
			'albumSecretGuess',
			'apiKeyGuess',
			'apiKeyUse',
			'authOther',
			'cardSetup',
			'contentReport',
			'deletionCodeGuess',
			'deletionCodeRequest',
			'favouriteChange',
			'favouriteListStart',
			'galleryKeyGuess',
			'galleryView',
			'inviteCodeRequest',
			'orderLinkSend',
			'orderPlace',
			'orderTokenGuess',
			'orderView',
			'photoDownload',
			'printFiles',
			'sellerConnect',
			'signinCodeGuess',
			'signinCodeRequest',
			'signupInviteGuess',
			'watermarkSample',
			'zipDownload'
		]);
		for (const rules of Object.values(LIMITS)) {
			for (const r of rules) {
				expect(r.limit).toBeGreaterThan(0);
				expect(r.windowMs).toBeGreaterThanOrEqual(60_000);
			}
		}
	});

	it('normalises emails so case and spaces cannot dodge a limit', () => {
		expect(normaliseEmail('  Amelia@Example.COM ')).toBe('amelia@example.com');
	});

	it('builds a 429 with Retry-After', async () => {
		const res = tooManyRequests({ retryAfterSeconds: 42 });
		expect(res.status).toBe(429);
		expect(res.headers.get('retry-after')).toBe('42');
		expect(await res.json()).toEqual({ error: 'too_many_requests', retryAfterSeconds: 42 });
	});
});

/* eslint-disable @typescript-eslint/require-await -- the fake keeps the gateway's async signatures */
import type { SellerAccountReading, SellerGateway } from './seller-gateway.ts';

// An in-memory Stripe for photographers' accounts (step 26). Tests set each account's state as
// Stripe would after sign-up, and send account events.

export function createFakeSeller() {
	let n = 0;
	// Unique across fakes: the test database keeps earlier tests' Stripe IDs.
	const run = Math.random().toString(36).slice(2, 10);
	const accounts = new Map<
		string,
		SellerAccountReading & { photographerId: string; email: string }
	>();
	const byKey = new Map<string, string>();
	const links: { accountId: string; refreshUrl: string; returnUrl: string }[] = [];

	const gateway: SellerGateway = {
		async createAccount({ photographerId, email, idempotencyKey }) {
			const known = byKey.get(idempotencyKey);
			if (known) return known;
			const id = `acct_${run}${++n}`;
			byKey.set(idempotencyKey, id);
			accounts.set(id, {
				photographerId,
				email,
				status: 'details_needed',
				detailsDue: true,
				closed: false
			});
			return id;
		},
		async onboardingLink(accountId, urls) {
			links.push({ accountId, ...urls });
			return `https://connect.stripe.test/setup/${accountId}`;
		},
		async readAccount(accountId) {
			const a = accounts.get(accountId);
			if (!a) throw new Error(`No such account: ${accountId}`);
			return { status: a.status, detailsDue: a.detailsDue, closed: a.closed };
		},
		parseAccountEvent() {
			throw new Error('Use the real gateway to test signatures');
		}
	};

	return {
		gateway,
		accounts,
		links,
		/** What Stripe would report after the photographer's sign-up. */
		set(accountId: string, reading: Partial<SellerAccountReading>) {
			Object.assign(accounts.get(accountId)!, reading);
		}
	};
}

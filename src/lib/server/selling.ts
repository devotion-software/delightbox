import { sellingBlock } from '../selling.ts';
import { ukToday } from '../expiry.ts';
import { ConflictError } from './data/errors.ts';
import type { createDataLayer } from './data/layer.ts';
import type { AccountEvent, SellerGateway } from './seller-gateway.ts';

// Selling (step 26): connecting the photographer's own Stripe account and keeping its status.
// Kept free of environment settings so tests run it with a fake; stripe.ts wires it up.

type Data = Pick<
	ReturnType<typeof createDataLayer>,
	'forPhotographer' | 'sellerAccounts' | 'stripeRecords'
>;

/** Thrown when online payment through Stripe is not switched on (CONNECT_ENABLED). */
export class ConnectOffError extends ConflictError {
	constructor() {
		super('connect_off', 'Online payment is not available yet.');
	}
}

export function createSelling(deps: {
	data: Data;
	/** Null when online payment is not switched on for the platform. */
	gateway: SellerGateway | null;
	origin: string;
	now?: () => Date;
}) {
	const { data } = deps;
	const now = deps.now ?? (() => new Date());

	function gateway() {
		if (!deps.gateway) throw new ConnectOffError();
		return deps.gateway;
	}

	/** Reads the account from Stripe and keeps what it says; a closed account is forgotten. */
	async function refresh(photographerId: string, stripeAccountId: string) {
		const reading = await gateway().readAccount(stripeAccountId);
		const mine = data.forPhotographer(photographerId).selling;
		if (reading.closed) await mine.forgetAccount();
		else
			await mine.setStatus(
				stripeAccountId,
				{ status: reading.status, detailsDue: reading.detailsDue },
				now()
			);
	}

	return {
		connectAvailable: deps.gateway !== null,

		/** The Selling page: settings, the account, and what (if anything) stops selling. */
		async view(photographerId: string) {
			const settings = await data.forPhotographer(photographerId).selling.settings();
			const connectAvailable = deps.gateway !== null;
			return {
				...settings,
				account: settings.account
					? {
							status: settings.account.status,
							detailsDue: settings.account.detailsDue,
							statusAt: settings.account.statusAt
						}
					: null,
				connectAvailable,
				block: sellingBlock({
					onlinePayment: settings.onlinePayment,
					paymentInstructions: settings.paymentInstructions,
					accountStatus: settings.account?.status ?? null,
					connectAvailable
				})
			};
		},

		/**
		 * Makes the photographer's Stripe account if they have none, and returns the address of
		 * Stripe's sign-up pages for it. Also used to finish sign-up or give Stripe more details.
		 */
		async startConnect(photographerId: string) {
			const g = gateway();
			const mine = data.forPhotographer(photographerId).selling;
			let account = (await mine.settings()).account;
			if (!account) {
				const contact = await data.stripeRecords.contactOf(photographerId);
				// One per day per photographer: a double click makes one account, not two.
				const stripeAccountId = await g.createAccount({
					photographerId,
					email: contact.email,
					businessName: contact.name,
					idempotencyKey: `seller-account-${photographerId}-${ukToday(now())}`
				});
				const saved = await mine.saveAccount(stripeAccountId);
				account = { ...saved, statusAt: saved.statusAt };
			}
			return g.onboardingLink(account.stripeAccountId, {
				refreshUrl: `${deps.origin}/account/selling?stripe=retry`,
				returnUrl: `${deps.origin}/account/selling?stripe=back`
			});
		},

		/** Back from Stripe: reads the account now rather than waiting for its events. */
		async refreshStatus(photographerId: string) {
			const account = (await data.forPhotographer(photographerId).selling.settings()).account;
			if (account && deps.gateway) await refresh(photographerId, account.stripeAccountId);
		},

		/**
		 * Stops selling through the connected account. It stays the photographer's in Stripe,
		 * with its money and history; they can remove Delightbox from their Stripe Dashboard.
		 */
		disconnect: (photographerId: string) =>
			data.forPhotographer(photographerId).selling.forgetAccount(),

		/** A verified account event: reads the account again and keeps its status. */
		async handleAccountEvent(event: AccountEvent) {
			if (!event.accountId) return 'ignored';
			const photographerId = await data.sellerAccounts.photographerFor(event.accountId);
			if (!photographerId) return 'ignored';
			const reading = await gateway().readAccount(event.accountId);
			if (reading.closed) {
				await data.sellerAccounts.forget(event.accountId);
				return 'forgotten';
			}
			await data.sellerAccounts.applyStatus(
				event.accountId,
				{ status: reading.status, detailsDue: reading.detailsDue },
				now()
			);
			return 'updated';
		}
	};
}

export type Selling = ReturnType<typeof createSelling>;

import {
	SELLING_BLOCK_MESSAGES,
	sellingBlock,
	type SellerStatus,
	type SellingBlock
} from '../selling.ts';
import { ukToday } from '../expiry.ts';
import { hasPricedSize, onSale, type PriceList } from '../price-list.ts';
import { ConflictError } from './data/errors.ts';
import type { createDataLayer } from './data/layer.ts';
import type { AccountEvent, SellerGateway } from './seller-gateway.ts';

// Selling (step 26): connecting the photographer's own Stripe account and keeping its status.
// Kept free of environment settings so tests run it with a fake; stripe.ts wires it up.

type Data = Pick<
	ReturnType<typeof createDataLayer>,
	'forPhotographer' | 'sellerAccounts' | 'stripeRecords'
>;

/** Thrown when an album is made paid while something stops the photographer selling. */
export class CannotSellError extends ConflictError {
	constructor(readonly block: SellingBlock) {
		super('cannot_sell', SELLING_BLOCK_MESSAGES[block]);
	}
}

type BuyingState = {
	onlinePayment: boolean;
	hasPaymentInstructions: boolean;
	sellerStatus: SellerStatus | null;
};

/** Whether nothing stops the gallery's photographer selling now. */
const buyingOpen = (g: BuyingState, connectAvailable: boolean) =>
	sellingBlock({
		onlinePayment: g.onlinePayment,
		paymentInstructions: g.hasPaymentInstructions ? 'set' : '',
		accountStatus: g.sellerStatus,
		connectAvailable
	}) === null;

/**
 * A gallery's prints for clients (step 31): the sizes on sale and postage, and whether buying
 * is open now. Null when print orders are off or nothing is priced.
 */
export function printSaleOf(
	g: BuyingState & { printOrdersEnabled: boolean },
	list: PriceList | null,
	connectAvailable: boolean
) {
	if (!g.printOrdersEnabled || !list) return null;
	const sale = onSale(list);
	if (!sale.products.length) return null;
	return {
		products: sale.products.map((p) => ({
			id: p.id,
			name: p.name,
			sizes: p.sizes.map((s) => ({
				id: s.id,
				label: s.label,
				unit: s.unit,
				widthTenths: s.widthTenths,
				heightTenths: s.heightTenths,
				pricePence: s.pricePence!
			}))
		})),
		postagePence: sale.postagePence,
		open: buyingOpen(g, connectAvailable),
		online: g.onlinePayment
	};
}

/** Thrown when prints are turned on with no priced size in the price list. */
export class NoPrintSizesError extends ConflictError {
	constructor() {
		super('no_print_sizes', 'Add a print size with a price on Account → Price list first.');
	}
}

/** A paid gallery's prices for clients, and whether buying is open now (step 27). */
export function saleOf(
	g: {
		downloadMode: 'free' | 'paid' | 'off';
		photoPricePence: number | null;
		albumPricePence: number | null;
		onlinePayment: boolean;
		hasPaymentInstructions: boolean;
		sellerStatus: SellerStatus | null;
	},
	connectAvailable: boolean
) {
	if (g.downloadMode !== 'paid' || g.photoPricePence === null) return null;
	return {
		photoPricePence: g.photoPricePence,
		albumPricePence: g.albumPricePence,
		/** False while something stops the photographer selling: prices show, buying does not. */
		open: buyingOpen(g, connectAvailable),
		/** Paid by card on Stripe's page; otherwise the buyer pays the photographer their way. */
		online: g.onlinePayment
	};
}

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
					enabled: settings.sellingEnabled,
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

		/** Throws CannotSellError when something stops the photographer selling. */
		async assertCanSell(photographerId: string) {
			const { block } = await this.view(photographerId);
			if (block) throw new CannotSellError(block);
		},

		/**
		 * Turning print orders on (step 31): needs a priced size in the price list and nothing
		 * stopping the photographer selling.
		 */
		async assertCanSellPrints(photographerId: string) {
			const list = await data.forPhotographer(photographerId).priceList.get();
			if (!hasPricedSize(list)) throw new NoPrintSizesError();
			await this.assertCanSell(photographerId);
		},

		/** A verified account event: reads the account again and keeps its status. */
		async handleAccountEvent(event: AccountEvent) {
			if (!event.accountId) return 'ignored';
			const photographerId = await data.sellerAccounts.photographerFor(event.accountId);
			if (!photographerId) return 'ignored';
			// Timed before asking Stripe: of two overlapping readings, the one asked later wins.
			const askedAt = now();
			const reading = await gateway().readAccount(event.accountId);
			if (reading.closed) {
				await data.sellerAccounts.forget(event.accountId);
				return 'forgotten';
			}
			await data.sellerAccounts.applyStatus(
				event.accountId,
				{ status: reading.status, detailsDue: reading.detailsDue },
				askedAt
			);
			return 'updated';
		}
	};
}

export type Selling = ReturnType<typeof createSelling>;

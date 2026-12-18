// Whether a photographer can sell (step 26), one rule for the server, the Selling page and the
// editor's Paid downloads option (step 27). Shared with the browser.

export type SellerStatus = 'details_needed' | 'pending' | 'active' | 'restricted';

export type SellingBlock =
	/** Selling is turned off for the whole account (Account → Selling). */
	| 'selling_off'
	/** Online payment is on, but card payments are not switched on for Delightbox yet. */
	| 'connect_unavailable'
	/** Online payment is on and no Stripe account is connected. */
	| 'connect_stripe'
	/** Stripe needs details, or is checking them. */
	| 'stripe_details'
	/** Stripe has stopped card payments on the account. */
	| 'stripe_restricted'
	/** Online payment is off and there are no instructions for clients. */
	| 'instructions_needed';

export function sellingBlock(s: {
	/** Selling on for the account; left out, it is. */
	enabled?: boolean;
	onlinePayment: boolean;
	paymentInstructions: string;
	accountStatus: SellerStatus | null;
	connectAvailable: boolean;
}): SellingBlock | null {
	if (s.enabled === false) return 'selling_off';
	if (!s.onlinePayment) return s.paymentInstructions.trim() ? null : 'instructions_needed';
	if (!s.connectAvailable) return 'connect_unavailable';
	if (!s.accountStatus) return 'connect_stripe';
	if (s.accountStatus === 'active') return null;
	return s.accountStatus === 'restricted' ? 'stripe_restricted' : 'stripe_details';
}

export const SELLING_BLOCK_MESSAGES: Record<SellingBlock, string> = {
	selling_off: 'Selling is turned off for your account.',
	connect_unavailable:
		'Online payment is not available yet. Turn it off to take payment your own way.',
	connect_stripe: 'Connect a Stripe account to take payment online.',
	stripe_details: 'Stripe needs a few more details, or is still checking them.',
	stripe_restricted:
		'Stripe has paused card payments on your account. Open your Stripe Dashboard to see why.',
	instructions_needed: 'Add payment instructions so clients know how to pay you.'
};

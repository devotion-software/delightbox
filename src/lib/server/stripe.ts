import {
	BILLING_ENABLED,
	CONNECT_ENABLED,
	ORIGIN,
	STRIPE_ACCOUNT_EVENTS_SECRET,
	STRIPE_SECRET_KEY,
	STRIPE_WEBHOOK_SECRET
} from '$app/env/private';
import * as data from './data/index.ts';
import { createSellerGateway } from './seller-gateway.ts';
import { createSelling } from './selling.ts';
import { createStripeBilling } from './stripe-billing.ts';
import { createStripeGateway } from './stripe-gateway.ts';

// The app's Stripe billing (step 22), switched on by BILLING_ENABLED=1.

if (BILLING_ENABLED && (!STRIPE_SECRET_KEY || !STRIPE_WEBHOOK_SECRET))
	throw new Error('BILLING_ENABLED=1 needs STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET');

export const gateway =
	BILLING_ENABLED && STRIPE_SECRET_KEY && STRIPE_WEBHOOK_SECRET
		? createStripeGateway(STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET)
		: null;

export const stripeBilling = createStripeBilling({ data, gateway, origin: ORIGIN });

// Selling (step 26): photographers' own Stripe accounts, switched on by CONNECT_ENABLED=1.

if (CONNECT_ENABLED && (!STRIPE_SECRET_KEY || !STRIPE_ACCOUNT_EVENTS_SECRET))
	throw new Error('CONNECT_ENABLED=1 needs STRIPE_SECRET_KEY and STRIPE_ACCOUNT_EVENTS_SECRET');

export const sellerGateway =
	CONNECT_ENABLED && STRIPE_SECRET_KEY && STRIPE_ACCOUNT_EVENTS_SECRET
		? createSellerGateway(STRIPE_SECRET_KEY, STRIPE_ACCOUNT_EVENTS_SECRET)
		: null;

export const selling = createSelling({ data, gateway: sellerGateway, origin: ORIGIN });

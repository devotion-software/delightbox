import {
	BILLING_ENABLED,
	ORIGIN,
	STRIPE_SECRET_KEY,
	STRIPE_WEBHOOK_SECRET
} from '$app/env/private';
import * as data from './data/index.ts';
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

import { z } from 'zod';

// What each order status is called on screen (steps 28 and 29), shared by the photographer's
// pages. "Paying" orders are still on Stripe's page and never shown to them.

export type OrderStatusName =
	'checkout' | 'awaiting_payment' | 'paid' | 'in_progress' | 'sent' | 'refunded' | 'cancelled';

export const ORDER_STATUS: Record<OrderStatusName, string> = {
	checkout: 'Paying',
	awaiting_payment: 'Awaiting payment',
	paid: 'Paid',
	in_progress: 'In progress',
	sent: 'Sent',
	refunded: 'Refunded',
	cancelled: 'Cancelled'
};

// Delivery addresses for prints (step 33), shared by the checkout form, the server and the
// pages that show them. UK only: postage is priced for the UK.

export type Shipping = {
	name: string;
	line1: string;
	line2: string | null;
	city: string;
	county: string | null;
	postcode: string;
	country: string;
};

/** A UK postcode, loosely: outward code, space optional, inward code. */
const POSTCODE = /^[A-Z]{1,2}[0-9][0-9A-Z]?\s?[0-9][A-Z]{2}$/i;

/** "sw1a1aa" → "SW1A 1AA". */
export function formatPostcode(text: string) {
	const t = text.replace(/\s+/g, '').toUpperCase();
	return t.length > 3 ? `${t.slice(0, -3)} ${t.slice(-3)}` : t;
}

/** Control characters (line breaks, tabs and the like): never in a name or an address line. */
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
/** One line of text: what goes on an order sheet or a parcel can never start a new line. */
export const oneLine = (text: z.ZodString) =>
	text.refine((t) => !CONTROL.test(t), { message: 'Use one line, without line breaks' });
/** Any text as one line: control characters become spaces (for text from Stripe). */
export const asOneLine = (text: string) => text.replace(new RegExp(CONTROL, 'g'), ' ').trim();

const optional = (max: number) =>
	oneLine(z.string().trim().max(max, `Keep this under ${max} characters`))
		.optional()
		.transform((v) => v || null);

/** The address typed at checkout when online payment is off. */
export const shippingInput = z.strictObject({
	name: oneLine(z.string().trim().min(1, 'Enter the name to post to').max(200)),
	line1: oneLine(z.string().trim().min(1, 'Enter the first line of the address').max(200)),
	line2: optional(200),
	city: oneLine(z.string().trim().min(1, 'Enter the town or city').max(100)),
	county: optional(100),
	postcode: z
		.string()
		.trim()
		.regex(POSTCODE, 'Enter a UK postcode, such as SW1A 1AA')
		.transform(formatPostcode)
});
export type ShippingInput = z.input<typeof shippingInput>;

/** The address as lines, for pages and emails. */
export const addressLines = (s: Shipping) =>
	[s.name, s.line1, s.line2, s.city, s.county, s.postcode, s.country === 'GB' ? null : s.country]
		.map((l) => l?.trim())
		.filter((l): l is string => !!l);

/**
 * A tracking number or link, given when prints are sent (step 34). Optional; a link must be
 * https, so the buyer's page can show it as a link without risk.
 */
export const trackingInput = oneLine(
	z.string().trim().max(200, 'Keep the tracking under 200 characters')
)
	.refine((t) => !/^[a-z][a-z0-9+.-]*:\/\//i.test(t) || trackingHref(t) !== null, {
		message: 'A tracking link must start with https://'
	})
	.transform((t) => t || null);

/** The tracking as a link, when it is an https address. */
export function trackingHref(tracking: string | null) {
	if (!tracking || !/^https:\/\//i.test(tracking)) return null;
	try {
		const url = new URL(tracking);
		return url.protocol === 'https:' && url.hostname ? url.href : null;
	} catch {
		return null;
	}
}

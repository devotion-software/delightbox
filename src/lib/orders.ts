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

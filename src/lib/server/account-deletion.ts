import { ConflictError, InvalidInputError } from './data/errors.ts';
import type { createDataLayer } from './data/layer.ts';
import type { OutboxMessage } from './data/email-outbox.ts';
import { accountDeletedEmail, deletionCodeEmail } from './email/templates.ts';
import { digitsOnly, sha256, sixDigits } from './secrets.ts';
import type { StripeBilling } from './stripe-billing.ts';

// Account deletion (step 25), by the photographer (confirmed with an emailed code) or by an
// admin. Kept free of environment settings so tests run it; accounts.ts wires it up.
//
// Order: final bills to Stripe, then the card removed, then the purge (one transaction: the
// galleries stop opening and everything owned goes, files queued for deletion from both
// buckets), then an email to the address that signed in. The Stripe customer is kept, with its
// invoices, as the accounting record.

type Data = Pick<ReturnType<typeof createDataLayer>, 'forPhotographer' | 'stripeRecords'>;

export const DELETION_CODE_MINUTES = 10;

/** Why a photographer may not delete their own account right now. */
export type DeletionRefusal = 'suspended' | 'report_open' | 'payment_overdue';

const REFUSALS: Record<DeletionRefusal | 'final_bill_unpaid', string> = {
	suspended:
		'Your account is suspended, so it cannot be deleted from here. Please contact us and we will help.',
	report_open:
		'One of your galleries has been reported and is being looked at, so the account cannot be deleted from here yet. Please contact us.',
	payment_overdue:
		'A bill is unpaid. Pay it or update your card on the Billing page, then delete the account.',
	final_bill_unpaid:
		'Your card did not pay the final bill. Update your card on the Billing page, then try again.'
};

export class DeletionRefusedError extends ConflictError {
	constructor(code: keyof typeof REFUSALS) {
		super(code, REFUSALS[code]);
	}
}

export function createAccountDeletion(deps: {
	data: Data;
	stripeBilling: StripeBilling;
	sendEmail: (message: OutboxMessage) => Promise<unknown>;
	/** Starts deleting queued files now rather than at the next run. */
	deleteFilesSoon?: () => void;
	appName: string;
	now?: () => Date;
}) {
	const { data, stripeBilling } = deps;
	const now = deps.now ?? (() => new Date());

	function refusalOf(s: { suspended: boolean; openReports: number; unpaidBills: number }) {
		if (s.suspended) return 'suspended' as const;
		if (s.openReports > 0) return 'report_open' as const;
		if (s.unpaidBills > 0) return 'payment_overdue' as const;
		return null;
	}

	async function mayDelete(photographerId: string) {
		const refusal = refusalOf(await data.forPhotographer(photographerId).deletion.summary());
		if (refusal) throw new DeletionRefusedError(refusal);
	}

	/** Bills, card, purge, email. `byAdmin` deletes even if the final bill is not paid. */
	async function remove(photographerId: string, byAdmin: boolean) {
		const contact = await data.stripeRecords.contactOf(photographerId).catch(() => null);
		const { billedPence, unpaid } = await stripeBilling.closingBills(photographerId);
		if (unpaid.length && !byAdmin) throw new DeletionRefusedError('final_bill_unpaid');
		if (stripeBilling.enabled) await stripeBilling.removeCard(photographerId);
		const keys = await data.forPhotographer(photographerId).purge.account();
		deps.deleteFilesSoon?.();
		if (contact) {
			// Not linked to the account: it has gone, and its emails with it.
			await deps.sendEmail({
				kind: 'account_deleted',
				priority: 1,
				to: contact.email,
				...accountDeletedEmail({
					appName: deps.appName,
					businessName: contact.name,
					billedPence,
					byAdmin
				})
			});
		}
		return { keys, billedPence };
	}

	return {
		/** What would go, the bill still to come, and why it cannot be deleted now (if so). */
		async preview(photographerId: string) {
			const mine = data.forPhotographer(photographerId);
			const [summary, orders, ordersWaiting, selling] = await Promise.all([
				mine.deletion.summary(),
				mine.orders.count(),
				mine.orders.waitingCount(),
				mine.selling.settings()
			]);
			const refusal = refusalOf(summary);
			return {
				albums: summary.albums,
				photos: summary.photos,
				storedBytes: summary.storedBytes,
				// Step 30: orders go too, and buyers' links stop working.
				orders,
				ordersWaiting,
				stripeConnected: selling.account !== null,
				refusal: refusal ? { code: refusal, message: REFUSALS[refusal] } : null,
				codeMinutes: DELETION_CODE_MINUTES
			};
		},

		/** Emails a code that confirms deletion. Rate-limited by the caller. */
		async requestCode(photographerId: string) {
			await mayDelete(photographerId);
			const contact = await data.stripeRecords.contactOf(photographerId);
			const code = sixDigits();
			const expiresAt = new Date(now().getTime() + DELETION_CODE_MINUTES * 60_000);
			await data.forPhotographer(photographerId).deletion.saveCode(sha256(code), expiresAt);
			await deps.sendEmail({
				kind: 'deletion_code',
				priority: 0,
				to: contact.email,
				wipeAt: expiresAt,
				photographerId,
				...deletionCodeEmail({
					appName: deps.appName,
					code,
					minutes: DELETION_CODE_MINUTES,
					businessName: contact.name
				})
			});
		},

		/** The photographer deletes their own account with the emailed code. */
		async confirm(photographerId: string, rawCode: string) {
			await mayDelete(photographerId);
			const code = digitsOnly(rawCode);
			const right =
				/^\d{6}$/.test(code) &&
				(await data.forPhotographer(photographerId).deletion.useCode(sha256(code)));
			if (!right)
				throw new InvalidInputError('Wrong code', [
					{ path: ['code'], message: 'That code is wrong or has expired. Ask for a new one.' }
				]);
			return remove(photographerId, false);
		},

		/** An admin deletes an account (recorded by the caller). */
		byAdmin: (photographerId: string) => remove(photographerId, true)
	};
}

export type AccountDeletion = ReturnType<typeof createAccountDeletion>;

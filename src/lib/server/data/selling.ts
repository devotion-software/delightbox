import type { SellerStatus } from '../../selling.ts';
import { and, eq, isNull, lte, or } from 'drizzle-orm';
import { z } from 'zod';
import type { Context } from './context.ts';
import { InvalidInputError, NotFoundError, parseInput } from './errors.ts';
import { MAX_PRICE_PENCE, MIN_PRICE_PENCE, pricesProblem } from '../../prices.ts';
import { photographer, sellerAccount } from './schema.ts';

// Selling (step 26): the photographer's payment settings and their own Stripe account. Client
// orders arrive in step 28. The account's status is set from what Stripe reports.

export type { SellerStatus };
export type SellerAccountState = { status: SellerStatus; detailsDue: boolean };

const INSTRUCTIONS_MAX = 2000;
const price = z.number().int().min(MIN_PRICE_PENCE).max(MAX_PRICE_PENCE).nullable().optional();

/** Read and changed by one photographer (forPhotographer(id).selling). */
export function sellingFunctions(ctx: Context, photographerId: string) {
	const { db } = ctx;
	const mine = eq(sellerAccount.photographerId, photographerId);

	return {
		/** Payment settings and the connected Stripe account, if any. */
		async settings() {
			const [[me], [account]] = await Promise.all([
				db
					.select({
						onlinePayment: photographer.onlinePayment,
						paymentInstructions: photographer.paymentInstructions,
						defaultPhotoPricePence: photographer.defaultPhotoPricePence,
						defaultAlbumPricePence: photographer.defaultAlbumPricePence
					})
					.from(photographer)
					.where(eq(photographer.id, photographerId)),
				db.select().from(sellerAccount).where(mine)
			]);
			if (!me) throw new NotFoundError('Photographer');
			return {
				onlinePayment: me.onlinePayment,
				paymentInstructions: me.paymentInstructions ?? '',
				/** Prices a new paid album starts with (step 27). */
				defaultPhotoPricePence: me.defaultPhotoPricePence,
				defaultAlbumPricePence: me.defaultAlbumPricePence,
				account: account
					? {
							stripeAccountId: account.stripeAccountId,
							status: account.status,
							detailsDue: account.detailsDue,
							statusAt: account.statusAt
						}
					: null
			};
		},

		/** Online payment on or off, and the plain-text instructions shown when it is off. */
		async update(input: {
			onlinePayment?: boolean;
			paymentInstructions?: string;
			defaultPhotoPricePence?: number | null;
			defaultAlbumPricePence?: number | null;
		}) {
			const values = parseInput(
				z.strictObject({
					onlinePayment: z.boolean().optional(),
					paymentInstructions: z
						.string()
						.trim()
						.max(INSTRUCTIONS_MAX, `Keep the instructions under ${INSTRUCTIONS_MAX} characters`)
						.optional(),
					defaultPhotoPricePence: price,
					defaultAlbumPricePence: price
				}),
				input
			);
			if (
				values.defaultPhotoPricePence !== undefined ||
				values.defaultAlbumPricePence !== undefined
			) {
				const now = await this.settings();
				const problem = pricesProblem({
					photoPricePence:
						values.defaultPhotoPricePence === undefined
							? now.defaultPhotoPricePence
							: values.defaultPhotoPricePence,
					albumPricePence:
						values.defaultAlbumPricePence === undefined
							? now.defaultAlbumPricePence
							: values.defaultAlbumPricePence
				});
				if (problem)
					throw new InvalidInputError(problem.message, [
						{
							path: [
								problem.field === 'photoPricePence'
									? 'defaultPhotoPricePence'
									: 'defaultAlbumPricePence'
							],
							message: problem.message
						}
					]);
			}
			const set = {
				...(values.defaultPhotoPricePence === undefined
					? {}
					: { defaultPhotoPricePence: values.defaultPhotoPricePence }),
				...(values.defaultAlbumPricePence === undefined
					? {}
					: { defaultAlbumPricePence: values.defaultAlbumPricePence }),
				...(values.onlinePayment === undefined ? {} : { onlinePayment: values.onlinePayment }),
				...(values.paymentInstructions === undefined
					? {}
					: { paymentInstructions: values.paymentInstructions || null })
			};
			if (Object.keys(set).length)
				await db.update(photographer).set(set).where(eq(photographer.id, photographerId));
			return this.settings();
		},

		/** Remembers the Stripe account made for this photographer. */
		async saveAccount(stripeAccountId: string) {
			await db.insert(sellerAccount).ignore().values({ photographerId, stripeAccountId });
			const [row] = await db.select().from(sellerAccount).where(mine);
			// Ignored because this photographer already has one, or another has this account.
			if (row?.stripeAccountId !== stripeAccountId)
				throw new Error('Could not save the Stripe account');
			return row;
		},

		/** The status Stripe reported for this photographer's own account. */
		async setStatus(stripeAccountId: string, state: SellerAccountState, at: Date) {
			await db
				.update(sellerAccount)
				.set({ ...state, statusAt: at })
				.where(
					and(
						mine,
						eq(sellerAccount.stripeAccountId, stripeAccountId),
						or(isNull(sellerAccount.statusAt), lte(sellerAccount.statusAt, at))
					)
				);
		},

		/**
		 * Stops selling through this Stripe account. The account stays the photographer's in
		 * Stripe; connecting again makes a new one.
		 */
		async forgetAccount() {
			const [result] = await db.delete(sellerAccount).where(mine);
			return result.affectedRows > 0;
		}
	};
}

/**
 * Stripe's account events (step 26). Unscoped because an event names a Stripe account, not a
 * photographer; every write is keyed by that account's ID.
 */
export function sellerAccountFunctions(ctx: Context) {
	const { db } = ctx;
	const byAccount = (id: string) => eq(sellerAccount.stripeAccountId, id);

	return {
		async photographerFor(stripeAccountId: string) {
			const [row] = await db
				.select({ photographerId: sellerAccount.photographerId })
				.from(sellerAccount)
				.where(byAccount(stripeAccountId));
			return row?.photographerId ?? null;
		},

		/** Applies a status read from Stripe at `at`; an older read never overwrites a newer. */
		async applyStatus(stripeAccountId: string, state: SellerAccountState, at: Date) {
			const [result] = await db
				.update(sellerAccount)
				.set({ ...state, statusAt: at })
				.where(
					and(
						byAccount(stripeAccountId),
						or(isNull(sellerAccount.statusAt), lte(sellerAccount.statusAt, at))
					)
				);
			return result.affectedRows > 0;
		},

		/** The account was closed in Stripe: forget it. */
		async forget(stripeAccountId: string) {
			const [result] = await db.delete(sellerAccount).where(byAccount(stripeAccountId));
			return result.affectedRows > 0;
		}
	};
}

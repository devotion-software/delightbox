import {
	billPence,
	estimatePence,
	averageSoFar,
	FREE_BYTES,
	MINIMUM_PENCE,
	PENCE_PER_GB,
	type MonthSoFar
} from '../billing.ts';
import { expiresAtFor, ukToday } from '../expiry.ts';
import type { PhotographerData } from './data/index.ts';

// A photographer's usage and bills (step 21), from the daily samples. Months are UK calendar
// months. A day with no sample takes the day before's (a missed run); days before the account
// existed count as zero. Stripe invoices arrive in step 22.

type Sample = { day: string; bytes: number };

/** "2026-12" → its first day, last day and length. */
export function monthDays(month: string) {
	const [y, m] = month.split('-').map(Number);
	const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
	return { first: `${month}-01`, last: `${month}-${String(days).padStart(2, '0')}`, days };
}

const dayOf = (month: string, d: number) => `${month}-${String(d).padStart(2, '0')}`;

/** One value per day from the 1st to `upTo` (inclusive), filling gaps with the day before. */
export function dailyValues(
	month: string,
	upTo: number,
	samples: { before: Sample | null; rows: Sample[] }
) {
	const byDay = new Map(samples.rows.map((r) => [r.day, r.bytes]));
	let last = samples.before?.bytes ?? 0;
	const values: number[] = [];
	for (let d = 1; d <= upTo; d++) {
		last = byDay.get(dayOf(month, d)) ?? last;
		values.push(last);
	}
	return values;
}

/** Months from `from` to `to` ("YYYY-MM"), newest first. */
function monthsBetween(from: string, to: string) {
	const out: string[] = [];
	let [y, m] = to.split('-').map(Number);
	for (;;) {
		const month = `${y}-${String(m).padStart(2, '0')}`;
		if (month < from) break;
		out.push(month);
		m -= 1;
		if (m === 0) [y, m] = [y - 1, 12];
	}
	return out;
}

/** A finished month's average and bill, from its samples. */
export async function monthBill(data: PhotographerData, month: string) {
	const md = monthDays(month);
	const values = dailyValues(month, md.days, await data.usage.between(md.first, md.last));
	const byteDays = values.reduce((t, v) => t + BigInt(v), 0n);
	return {
		month,
		averageBytes: Number(byteDays / BigInt(md.days)),
		pence: billPence(byteDays, md.days)
	};
}

/**
 * The bills still to send when an account is deleted (step 25): last month if it has no bill
 * yet (the monthly run bills it from the 2nd), and this month so far. Days after today count
 * as zero, as days before an account existed do; today is what is stored now.
 */
export async function closingBills(data: PhotographerData, now = new Date()) {
	const today = ukToday(now);
	const month = today.slice(0, 7);
	const [me, invoices] = await Promise.all([data.photographer.get(), data.billing.invoices()]);
	const billed = new Set(invoices.map((i) => i.month));
	const bills: { month: string; averageBytes: number; pence: number }[] = [];

	const last = previousMonth(month);
	if (!billed.has(last) && me.createdAt < expiresAtFor(monthDays(last).last))
		bills.push(await monthBill(data, last));

	if (!billed.has(month)) {
		const { first, days } = monthDays(month);
		const [samples, storedBytes] = await Promise.all([
			data.usage.between(first, today),
			data.albums.storedBytes()
		]);
		const daily = dailyValues(month, Number(today.slice(8)), samples);
		if (!samples.rows.some((r) => r.day === today)) daily[daily.length - 1] = storedBytes;
		const byteDays = daily.reduce((t, v) => t + BigInt(v), 0n);
		bills.push({
			month,
			averageBytes: Number(byteDays / BigInt(days)),
			pence: billPence(byteDays, days)
		});
	}
	return bills;
}

/** The month before a "YYYY-MM" month. */
export function previousMonth(month: string) {
	const [y, m] = month.split('-').map(Number);
	return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** Past months shown on the Billing page. */
const HISTORY_MONTHS = 12;

export async function billingView(
	data: PhotographerData,
	{
		now = new Date(),
		history = true,
		cardRequired = false
	}: {
		now?: Date;
		history?: boolean;
		/** Card payments are on (step 23): storing more than 1 GB needs a card. */
		cardRequired?: boolean;
	} = {}
) {
	const today = ukToday(now);
	const month = today.slice(0, 7);
	const { first, days } = monthDays(month);
	const [storedBytes, samples, since, customer, invoices, capPence, block] = await Promise.all([
		data.albums.storedBytes(),
		data.usage.between(first, today),
		data.usage.since(),
		data.billing.customer(),
		data.billing.invoices(),
		data.billing.spendCap(),
		// What would stop even one more byte: shown as "New uploads are paused".
		data.billing.uploadBlock(1, { cardRequired })
	]);
	const invoiceFor = new Map(invoices.map((i) => [i.month, i]));
	const daily = dailyValues(month, Number(today.slice(8)), samples);
	// Today not sampled yet: today's value is what is stored now.
	if (!samples.rows.some((r) => r.day === today)) daily[daily.length - 1] = storedBytes;
	const current: MonthSoFar = { days, daily, storedBytes };

	const past = monthsBetween(ukToday(since).slice(0, 7), month)
		.slice(1, history ? HISTORY_MONTHS + 1 : 1)
		.map(async (m) => {
			// A sent bill is what was charged; months before billing began show the sum alone.
			const sent = invoiceFor.get(m);
			const bill = sent
				? { month: m, averageBytes: sent.averageBytes, pence: sent.amountPence }
				: await monthBill(data, m);
			return {
				...bill,
				status: sent?.status ?? null,
				number: sent?.number ?? null,
				hostedUrl: sent?.hostedUrl ?? null,
				pdfUrl: sent?.pdfUrl ?? null
			};
		});

	return {
		prices: { freeBytes: FREE_BYTES, pencePerGb: PENCE_PER_GB, minimumPence: MINIMUM_PENCE },
		current: {
			month,
			days,
			daysSoFar: daily.length,
			storedBytes,
			/** Average over the days so far. */
			averageBytes: averageSoFar(current),
			/** The month's bill if storage stays as it is. */
			estimatePence: estimatePence(current),
			/** For the cost preview (src/lib/billing.ts costOfAdding). */
			daily
		},
		months: await Promise.all(past),
		card:
			customer?.paymentMethodId && customer.cardLast4
				? {
						brand: customer.cardBrand ?? 'card',
						last4: customer.cardLast4,
						expMonth: customer.cardExpMonth ?? 0,
						expYear: customer.cardExpYear ?? 0
					}
				: null,
		/** Monthly spending limit in pence, or null (step 23). */
		capPence,
		/** Why new uploads are paused right now, if they are (step 23). */
		uploadBlock: block,
		/** Bills Stripe could not take, oldest first: they need the photographer. */
		unpaid: invoices
			.filter((i) => i.status === 'failed' || i.status === 'action_required')
			.reverse()
			.map((i) => ({
				month: i.month,
				amountPence: i.amountPence,
				status: i.status,
				hostedUrl: i.hostedUrl
			}))
	};
}

export type BillingView = Awaited<ReturnType<typeof billingView>>;

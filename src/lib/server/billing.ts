import {
	billPence,
	estimatePence,
	averageSoFar,
	FREE_BYTES,
	MINIMUM_PENCE,
	PENCE_PER_GB,
	type MonthSoFar
} from '../billing.ts';
import { ukToday } from '../expiry.ts';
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

/** Past months shown on the Billing page. */
const HISTORY_MONTHS = 12;

export async function billingView(
	data: PhotographerData,
	{ now = new Date(), history = true } = {}
) {
	const today = ukToday(now);
	const month = today.slice(0, 7);
	const { first, days } = monthDays(month);
	const [storedBytes, samples, since] = await Promise.all([
		data.albums.storedBytes(),
		data.usage.between(first, today),
		data.usage.since()
	]);
	const daily = dailyValues(month, Number(today.slice(8)), samples);
	// Today not sampled yet: today's value is what is stored now.
	if (!samples.rows.some((r) => r.day === today)) daily[daily.length - 1] = storedBytes;
	const current: MonthSoFar = { days, daily, storedBytes };

	const past = monthsBetween(ukToday(since).slice(0, 7), month)
		.slice(1, history ? HISTORY_MONTHS + 1 : 1)
		.map(async (m) => {
			const md = monthDays(m);
			const values = dailyValues(m, md.days, await data.usage.between(md.first, md.last));
			const byteDays = values.reduce((t, v) => t + BigInt(v), 0n);
			return {
				month: m,
				averageBytes: Number(byteDays / BigInt(md.days)),
				pence: billPence(byteDays, md.days)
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
		months: await Promise.all(past)
	};
}

export type BillingView = Awaited<ReturnType<typeof billingView>>;

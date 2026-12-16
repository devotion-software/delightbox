// Platform billing arithmetic (step 21, docs/SPEC.md "Platform billing"). Pure functions,
// shared by the server and the browser so the cost preview matches the bill. Money is integer
// pence (CLAUDE.md rule 7); byte sums use BigInt so no step loses precision.

/** 1 GB = 1,000,000,000 bytes (docs/SPEC.md). */
export const GB = 1_000_000_000;
export const FREE_BYTES = GB;
export const PENCE_PER_GB = 5;
/** Anyone whose average is over 1 GB pays at least this. */
export const MINIMUM_PENCE = 100;

/**
 * The bill for a month, from the sum of its daily stored bytes and its number of days: the
 * average above 1 GB at 5p a GB, fractions included, rounded to the nearest penny (halves up),
 * at least £1 once the average is over 1 GB.
 */
export function billPence(byteDays: bigint, days: number): number {
	if (days <= 0) return 0;
	const d = BigInt(days);
	const free = BigInt(FREE_BYTES) * d;
	if (byteDays <= free) return 0;
	// pence = (average - 1 GB) × 5 / 1 GB = (byteDays - free) × 5 / (days × 1 GB)
	const numerator = (byteDays - free) * BigInt(PENCE_PER_GB) * 2n;
	const denominator = d * BigInt(GB) * 2n;
	const pence = Number((numerator + denominator / 2n) / denominator);
	return Math.max(MINIMUM_PENCE, pence);
}

/** The bill for a month at a steady average. */
export const billForAverage = (averageBytes: number) => billPence(BigInt(averageBytes), 1);

/**
 * The month so far: daily stored bytes for the days that have passed (today included), with
 * the month's length. Days before the account existed count as zero (owner, Phase 3).
 */
export type MonthSoFar = {
	days: number;
	/** One value per day so far. */
	daily: number[];
	/** Stored now. */
	storedBytes: number;
};

const sum = (values: number[]) => values.reduce((t, v) => t + BigInt(v), 0n);

/** The month's bill if storage stays as it is now for the rest of the month. */
export function estimatePence(m: MonthSoFar) {
	const rest = Math.max(0, m.days - m.daily.length);
	return billPence(sum(m.daily) + BigInt(m.storedBytes) * BigInt(rest), m.days);
}

/** The average stored over the days so far. */
export function averageSoFar(m: MonthSoFar) {
	if (m.daily.length === 0) return m.storedBytes;
	return Number(sum(m.daily) / BigInt(m.daily.length));
}

/**
 * What adding `bytes` now does to this month's estimate, and to a full month's bill at the
 * new level. Shown before an upload.
 */
export function costOfAdding(m: MonthSoFar, bytes: number) {
	const now = estimatePence(m);
	const after = estimatePence({ ...m, storedBytes: m.storedBytes + bytes });
	return {
		thisMonthPence: after - now,
		monthlyPence: billForAverage(m.storedBytes + bytes) - billForAverage(m.storedBytes)
	};
}

/** "£1.85", "34p", "£0.00". */
export function formatPence(pence: number) {
	if (pence > 0 && pence < 100) return `${pence}p`;
	return `£${(pence / 100).toFixed(2)}`;
}

/** Why new uploads are refused (step 23). Galleries always stay online. */
export type UploadBlock =
	| { code: 'suspended'; message: string }
	| { code: 'payment_overdue'; message: string }
	| { code: 'card_needed'; message: string }
	| { code: 'spending_cap'; message: string; capPence: number; billPence: number };

export const UPLOAD_BLOCK_CODES = [
	'suspended',
	'payment_overdue',
	'card_needed',
	'spending_cap'
] as const;

/**
 * Whether storing `addingBytes` more may start. `storedBytes` counts finished originals and
 * uploads already in progress. The cap is compared with the monthly bill at the new level, so
 * keeping under it keeps next month's bill under it too (owner, step 23).
 */
export function uploadBlock(input: {
	storedBytes: number;
	addingBytes: number;
	capPence: number | null;
	/** Card payments are on (BILLING_ENABLED): only then is a card asked for. */
	cardRequired: boolean;
	hasCard: boolean;
	unpaidBills: number;
	/** Suspended by a platform admin (step 24). */
	suspended?: boolean;
}): UploadBlock | null {
	if (input.suspended)
		return {
			code: 'suspended',
			message:
				'Your account is suspended, so your galleries are offline and new uploads are paused.'
		};
	if (input.unpaidBills > 0)
		return {
			code: 'payment_overdue',
			message: 'New uploads are paused until your overdue bill is paid. Your galleries stay online.'
		};
	const after = input.storedBytes + input.addingBytes;
	if (input.cardRequired && !input.hasCard && after > FREE_BYTES)
		return {
			code: 'card_needed',
			message: 'Add a card to store more than your free 1 GB. Your galleries stay online.'
		};
	if (input.capPence !== null) {
		const bill = billForAverage(after);
		if (bill > input.capPence)
			return {
				code: 'spending_cap',
				message: `This would take your monthly bill to ${formatPence(bill)}, over your ${formatPence(input.capPence)} limit. Raise the limit or remove photos to upload more.`,
				capPence: input.capPence,
				billPence: bill
			};
	}
	return null;
}

/** Limits are whole pence, at least the bill minimum. */
export const MIN_CAP_PENCE = MINIMUM_PENCE;

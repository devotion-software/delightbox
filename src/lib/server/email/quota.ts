// Resend's free plan: 100 emails per UTC day, 3,000 per month, shared by all email.
// Sign-in codes may use everything; other email stops early, keeping a reserve so
// photographers can always sign in. A limit of 0 means "no limit" (paid Resend plans have
// no daily cap).

export type QuotaLimits = {
	daily: number;
	monthly: number;
	dailyReserve: number;
	monthlyReserve: number;
};

export const DEFAULT_QUOTA: QuotaLimits = {
	daily: 100,
	monthly: 3000,
	dailyReserve: 20,
	monthlyReserve: 200
};

const room = (limit: number, reserve: number, used: number) =>
	limit === 0 ? Infinity : Math.max(0, limit - reserve - used);

/** How many more emails of each priority may be sent right now. */
export function budget(sent: { today: number; month: number }, q: QuotaLimits) {
	return {
		urgent: Math.min(room(q.daily, 0, sent.today), room(q.monthly, 0, sent.month)),
		normal: Math.min(
			room(q.daily, q.dailyReserve, sent.today),
			room(q.monthly, q.monthlyReserve, sent.month)
		)
	};
}

/** When the normal-priority budget next opens up. */
export function nextReset(sent: { today: number; month: number }, q: QuotaLimits, now: Date) {
	const monthFull = q.monthly !== 0 && sent.month >= q.monthly - q.monthlyReserve;
	return monthFull ? nextUtcMonth(now) : nextUtcMidnight(now);
}

export const nextUtcMidnight = (now: Date) =>
	new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));

export const nextUtcMonth = (now: Date) =>
	new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));

import { rateLimits } from './data/index.ts';
import { LIMITS, type LimitName, type LimitOutcome, type LimitValues } from './limits.ts';

/**
 * Counts one attempt against a named limit from limits.ts:
 *   const outcome = await checkLimit('albumSecretGuess', { albumIp: `${id}|${ip}`, album: id });
 *   if (!outcome.allowed) return tooManyRequests(outcome);
 */
export function checkLimit<N extends LimitName>(
	name: N,
	values: LimitValues<N>
): Promise<LimitOutcome> {
	return rateLimits.hit(name, LIMITS[name], values);
}

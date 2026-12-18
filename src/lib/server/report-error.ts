/**
 * Error reporting for background work and caught failures (jobs, emails, zips, Stripe calls),
 * as in Wrappy (owner, 18 Dec 2026). Always logs to the console; when SENTRY_DSN is set
 * (src/instrumentation.server.ts), also sends the error to Sentry, tagged with where it came
 * from. Request errors go through handleError in hooks.server.ts instead.
 *
 * Nothing personal is sent: src/lib/sentry.ts scrubs IDs, tokens, gallery addresses and email
 * addresses from every event, and the user is an ID, never an email.
 */
import * as Sentry from '@sentry/sveltekit';

export interface ErrorContext {
	/** Where it happened, e.g. 'jobs', 'email', 'orders'. */
	source: string;
	/** What was being done, for the log line and the event, e.g. "refund of order {id}". */
	doing?: string;
	extra?: Record<string, string | number | boolean | null>;
}

/** Logs an error and sends it to Sentry. Never throws: reporting a failure must not cause another. */
export function reportError(error: unknown, ctx: ErrorContext): void {
	console.error(`[${ctx.source}] ${ctx.doing ? `${ctx.doing}: ` : ''}${String(error)}`);
	try {
		Sentry.withScope((scope) => {
			scope.setTag('source', ctx.source);
			if (ctx.doing) scope.setExtra('doing', ctx.doing);
			if (ctx.extra) scope.setExtras(ctx.extra);
			Sentry.captureException(error);
		});
	} catch (e) {
		console.error('[errors] could not report to Sentry', e);
	}
}

import type { Housekeeping } from '../data/housekeeping.ts';

// Runs recurring tasks (step 8b). Every app container runs a scheduler; scheduled_task's lock
// makes sure each task runs in one container at a time, also while Coolify briefly runs the
// old and new release side by side.

export type Schedule = { everyMinutes: number } | { dailyAtUtcHour: number };

export type TaskDefinition = {
	name: string;
	schedule: Schedule;
	/** Longest the task may run; the lock lasts this long, plus a margin. */
	maxMinutes: number;
	run: (timeLeft: () => boolean) => Promise<string>;
};

export function nextRun(schedule: Schedule, after: Date): Date {
	if ('everyMinutes' in schedule) return new Date(after.getTime() + schedule.everyMinutes * 60_000);
	const next = new Date(after);
	next.setUTCHours(schedule.dailyAtUtcHour, 0, 0, 0);
	if (next <= after) next.setUTCDate(next.getUTCDate() + 1);
	return next;
}

export function createScheduler(o: {
	housekeeping: Pick<Housekeeping, 'tasks'>;
	tasks: TaskDefinition[];
	now?: () => Date;
	log?: (message: string) => void;
	/** A task that threw, or the scheduler itself failing: reported to Sentry (index.ts). */
	onError?: (error: unknown, where: string) => void;
}) {
	const now = o.now ?? (() => new Date());
	const log = o.log ?? console.log;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let running: Promise<unknown> | undefined;
	let stopped = true;
	// Set by stop(): long tasks see it through timeLeft and end at their next batch.
	let stopping = false;
	let ensured = false;

	/** Runs every due task this container can take. Returns the names it ran. */
	async function runDue() {
		if (!ensured) {
			// A new task runs at its first scheduled time; frequent ones straight away.
			for (const t of o.tasks) {
				const first = 'everyMinutes' in t.schedule ? now() : nextRun(t.schedule, now());
				await o.housekeeping.tasks.ensure(t.name, first);
			}
			ensured = true;
		}
		const ran: string[] = [];
		for (const t of o.tasks) {
			if (stopping) break;
			const lockMs = (t.maxMinutes + 5) * 60_000;
			const token = await o.housekeeping.tasks.take(t.name, lockMs);
			if (!token) continue;
			const deadline = now().getTime() + t.maxMinutes * 60_000;
			const timeLeft = () => !stopping && now().getTime() < deadline;
			let result: string | undefined;
			let error: string | undefined;
			try {
				result = await t.run(timeLeft);
			} catch (e) {
				const cause = (e as { cause?: Error }).cause;
				error = `${String(e)}${cause ? ` (cause: ${cause.message})` : ''}`;
				log(`[jobs] ${t.name} failed: ${error}`);
				o.onError?.(e, t.name);
			}
			await o.housekeeping.tasks.finish(t.name, token, {
				nextRunAt: nextRun(t.schedule, now()),
				result,
				error
			});
			ran.push(t.name);
		}
		return ran;
	}

	async function tick(intervalMs: number) {
		try {
			running = runDue();
			await running;
		} catch (error) {
			log(`[jobs] scheduler error: ${String(error)}`);
			o.onError?.(error, 'scheduler');
		} finally {
			running = undefined;
			if (!stopped) timer = setTimeout(() => void tick(intervalMs), intervalMs);
		}
	}

	return {
		runDue,
		start(intervalMs = 60_000) {
			if (!stopped) return;
			stopped = false;
			stopping = false;
			timer = setTimeout(() => void tick(intervalMs), 5_000);
		},
		/** Lets the current task notice (timeLeft turns false) and waits for it. */
		async stop() {
			stopped = true;
			stopping = true;
			if (timer) clearTimeout(timer);
			await running;
		}
	};
}

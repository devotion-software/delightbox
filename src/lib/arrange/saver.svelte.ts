// Saves arrangement changes one after another, in the order made, and says how it went.
// When everything is saved (or a save failed), `settled` runs: the page reloads its data, so
// it shows the server's order, which after a failure puts things back where they were.

type Job = { path: string; method: 'POST' | 'PUT'; body: unknown };

export class Saver {
	message = $state('');
	busy = $state(false);
	#queue: Job[] = [];
	#settled: () => Promise<unknown> | void;
	#fetch: typeof fetch;

	constructor(
		settled: () => Promise<unknown> | void,
		fetcher: typeof fetch = (...a) => fetch(...a)
	) {
		this.#settled = settled;
		this.#fetch = fetcher;
	}

	save(job: Job) {
		this.#queue.push(job);
		if (!this.busy) void this.#run();
	}

	async #run() {
		this.busy = true;
		this.message = 'Saving…';
		let failed = false;
		while (this.#queue.length) {
			const job = this.#queue.shift()!;
			try {
				const res = await this.#fetch(job.path, {
					method: job.method,
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify(job.body)
				});
				if (res.ok) continue;
				const body = (await res.json().catch(() => ({}))) as { error?: string };
				this.message =
					res.status === 409
						? 'This album was changed somewhere else. It now shows the latest order.'
						: `The new order could not be saved (${body.error ?? res.status}). It has been put back.`;
			} catch {
				this.message =
					'The new order could not be saved: check your connection. It has been put back.';
			}
			failed = true;
			this.#queue = [];
		}
		if (!failed) this.message = 'Saved';
		// Not busy first, so the reloaded data is shown.
		this.busy = false;
		await this.#settled();
	}
}

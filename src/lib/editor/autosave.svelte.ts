// Saves the design shortly after each change, one save at a time, always the latest version.

export class Autosave<T> {
	status = $state<'saved' | 'waiting' | 'saving' | 'failed'>('saved');
	error = $state('');
	#last: string;
	#pending: T | null = null;
	#timer: ReturnType<typeof setTimeout> | undefined;
	#running: Promise<void> | null = null;
	#save: (value: T) => Promise<unknown>;
	#delay: number;

	constructor(initial: T, save: (value: T) => Promise<unknown>, delay = 500) {
		this.#last = JSON.stringify(initial);
		this.#save = save;
		this.#delay = delay;
	}

	/** Call with the current value after every change; nothing happens if it is unchanged. */
	changed(value: T) {
		if (JSON.stringify(value) === this.#last && !this.#pending) return;
		this.#pending = value;
		this.status = 'waiting';
		clearTimeout(this.#timer);
		this.#timer = setTimeout(() => void this.flush(), this.#delay);
	}

	/** Save now (before publishing or leaving). Resolves once everything is saved. */
	async flush(): Promise<void> {
		clearTimeout(this.#timer);
		if (this.#running) await this.#running;
		const value = this.#pending;
		if (value === null) return;
		this.#pending = null;
		const text = JSON.stringify(value);
		if (text === this.#last) {
			this.status = 'saved';
			return;
		}
		this.status = 'saving';
		this.#running = this.#save(value).then(
			() => {
				this.#last = text;
				this.error = '';
				if (!this.#pending) this.status = 'saved';
			},
			(e: unknown) => {
				this.#pending ??= value;
				this.status = 'failed';
				this.error = e instanceof Error ? e.message : 'Not saved.';
			}
		);
		await this.#running;
		this.#running = null;
		if (this.#pending && (this.status as string) !== 'failed') await this.flush();
	}

	/** Whether there is anything not yet saved. */
	get dirty() {
		return this.status !== 'saved';
	}
}

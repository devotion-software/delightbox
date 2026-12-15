import { SvelteSet } from 'svelte/reactivity';

// A client's favourites in one gallery (step 16). Hearts change at once and are saved in the
// background; a failed save puts the heart back and says so. A visitor without an invited
// email gives a name before their first pick (the photographer sees whose list it is).
// With no gallery key (the editor's preview) hearts work locally and nothing is saved.

export type FavouritesState = { name: string | null; photoIds: string[]; needsName: boolean };

type Reply = { favourites: { name: string | null; photoIds: string[] } };

export class Favourites {
	ids = new SvelteSet<string>();
	name = $state<string | null>(null);
	needsName = $state(false);
	/** A short message after a failed save, for a status region. */
	message = $state('');
	#key: string | null;
	#fetch: typeof fetch;
	#inFlight = 0;

	constructor(
		key: string | null,
		initial: FavouritesState,
		options: { fetch?: typeof fetch } = {}
	) {
		this.#key = key;
		this.#fetch = options.fetch ?? ((...args) => fetch(...args));
		for (const id of initial.photoIds) this.ids.add(id);
		this.name = initial.name;
		this.needsName = initial.needsName;
	}

	has(id: string) {
		return this.ids.has(id);
	}

	get count() {
		return this.ids.size;
	}

	/**
	 * Adds or removes a photo. Returns 'name' when the visitor must give a name first (call
	 * `start` with it); otherwise saves in the background.
	 */
	toggle(id: string): 'name' | 'saving' {
		if (this.ids.has(id)) {
			this.ids.delete(id);
			void this.#save('DELETE', id, undefined, () => this.ids.add(id));
			return 'saving';
		}
		if (this.needsName && this.#key) return 'name';
		this.ids.add(id);
		void this.#save('PUT', id, undefined, () => this.ids.delete(id));
		return 'saving';
	}

	/** The first pick, with the visitor's name. Resolves to false if it was not saved. */
	async start(name: string, id: string) {
		this.ids.add(id);
		const saved = await this.#save('PUT', id, name, () => this.ids.delete(id));
		if (saved) {
			this.needsName = false;
			this.name = name.trim();
		}
		return saved;
	}

	async #save(method: 'PUT' | 'DELETE', id: string, name: string | undefined, undo: () => void) {
		if (!this.#key) return true;
		this.message = '';
		this.#inFlight++;
		try {
			const res = await this.#fetch(
				`/api/v1/galleries/${this.#key}/favourites/${encodeURIComponent(id)}`,
				name === undefined
					? { method }
					: {
							method,
							headers: { 'content-type': 'application/json' },
							body: JSON.stringify({ name })
						}
			);
			if (!res.ok) {
				const body = (await res.json().catch(() => ({}))) as { error?: string };
				if (body.error === 'name_needed') this.needsName = true;
				throw new Error(body.error ?? String(res.status));
			}
			const reply = (await res.json()) as Reply;
			// The server's list is the truth (another tab may have changed it), but only once no
			// other change is on its way, or a quick second tap would flicker back.
			if (this.#inFlight === 1) {
				this.ids.clear();
				for (const p of reply.favourites.photoIds) this.ids.add(p);
			}
			this.name = reply.favourites.name;
			return true;
		} catch (e) {
			undo();
			this.message =
				e instanceof Error && e.message === 'too_many_requests'
					? 'Too many changes at once. Please wait a moment and try again.'
					: 'That change was not saved. Please try again.';
			return false;
		} finally {
			this.#inFlight--;
		}
	}
}

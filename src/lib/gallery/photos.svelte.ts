// Keeps a client gallery's photo links fresh. Links expire (CLAUDE.md rule 2), and a gallery
// can stay open for hours: links are fetched again shortly before they expire, when the tab
// comes back into view after that, or when an image fails to load.

export type ClientPhoto = {
	id: string;
	folderId: string | null;
	filename: string;
	width: number;
	height: number;
	/** The original's size. */
	bytes: number;
	/** Its watermarked copy is still being made: the links show a placeholder (step 19). */
	waiting: boolean;
	/** False: a file the browser could not make a picture of, shown as a tile; links are null. */
	hasPreview: boolean;
	/** Whether it can be downloaded or bought (18 Dec 2026); false: view only. */
	downloadable: boolean;
	/** Whether prints can be ordered of it. */
	printable: boolean;
	thumbUrl: string | null;
	previewUrl: string | null;
};

type Page = { photos: ClientPhoto[]; nextCursor: string | null; linksExpireAt: string };

/** Fetch again this long before links expire. */
export const REFRESH_AHEAD_MS = 10 * 60_000;
/** While watermarked copies are being made, check again this often. */
export const WAITING_REFRESH_MS = 20_000;
/** After an image fails, do not refetch more often than this (a broken file would loop). */
const FAILURE_PAUSE_MS = 30_000;

export class GalleryPhotos {
	photos = $state<ClientPhoto[]>([]);
	expiresAt = $state(0);
	#key: string;
	#fetch: typeof fetch;
	#now: () => number;
	#refreshing: Promise<void> | null = null;
	#lastRefresh = 0;
	#timer: ReturnType<typeof setTimeout> | undefined;

	constructor(
		key: string,
		initial: { photos: ClientPhoto[]; linksExpireAt: string | Date },
		options: { fetch?: typeof fetch; now?: () => number } = {}
	) {
		this.#key = key;
		this.#fetch = options.fetch ?? ((...args) => fetch(...args));
		this.#now = options.now ?? Date.now;
		this.photos = initial.photos;
		this.expiresAt =
			typeof initial.linksExpireAt === 'string'
				? Date.parse(initial.linksExpireAt)
				: initial.linksExpireAt.getTime();
	}

	/** Fetches every page again and swaps in the new links. Concurrent calls share one fetch. */
	refresh() {
		this.#refreshing ??= this.#load().finally(() => (this.#refreshing = null));
		return this.#refreshing;
	}

	async #load() {
		this.#lastRefresh = this.#now();
		const photos: ClientPhoto[] = [];
		let cursor: string | null = null;
		let expiresAt = Infinity;
		do {
			const query: string = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
			const res = await this.#fetch(`/api/v1/galleries/${this.#key}/photos${query}`);
			if (!res.ok) throw new Error(`Could not refresh photos (${res.status})`);
			const page = (await res.json()) as Page;
			photos.push(...page.photos);
			expiresAt = Math.min(expiresAt, Date.parse(page.linksExpireAt));
			cursor = page.nextCursor;
		} while (cursor);
		this.photos = photos;
		this.expiresAt = expiresAt;
		this.#schedule();
	}

	/** An image did not load: most likely its link expired (a laptop woke from sleep). */
	imageFailed() {
		if (this.#now() - this.#lastRefresh < FAILURE_PAUSE_MS) return;
		void this.refresh().catch(() => undefined);
	}

	/** True when links are within REFRESH_AHEAD_MS of expiring. */
	get stale() {
		return this.#now() >= this.expiresAt - REFRESH_AHEAD_MS;
	}

	/** Photos still waiting for their watermarked copy. */
	get waiting() {
		return this.photos.filter((p) => p.waiting).length;
	}

	#schedule() {
		clearTimeout(this.#timer);
		const untilStale = Math.max(0, this.expiresAt - REFRESH_AHEAD_MS - this.#now());
		const wait = this.waiting ? Math.min(untilStale, WAITING_REFRESH_MS) : untilStale;
		this.#timer = setTimeout(() => void this.refresh().catch(() => undefined), wait);
	}

	/** Starts the timers; returns a function that stops them. Call from an effect. */
	start() {
		this.#schedule();
		// Timers do not run while a computer sleeps: check again when the tab is shown.
		const onVisible = () => {
			if (document.visibilityState === 'visible' && this.stale)
				void this.refresh().catch(() => undefined);
		};
		document.addEventListener('visibilitychange', onVisible);
		return () => {
			clearTimeout(this.#timer);
			document.removeEventListener('visibilitychange', onVisible);
		};
	}
}

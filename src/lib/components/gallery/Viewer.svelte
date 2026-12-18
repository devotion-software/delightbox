<script lang="ts">
	import type { Basket } from '#lib/gallery/basket.svelte.ts';
	import type { Favourites } from '#lib/gallery/favourites.svelte.ts';
	import type { Purchases } from '#lib/gallery/purchases.svelte.ts';
	import { formatPrice } from '#lib/prices.ts';
	import type { ClientPhoto } from '#lib/gallery/photos.svelte.ts';
	import FileTile from '../FileTile.svelte';
	import HeartButton from './HeartButton.svelte';

	// The full-screen viewer, in the gallery's colours. Arrow keys step; Escape closes.

	type Props = {
		/**
		 * The gallery's design variables. The dialog sits outside the gallery's element, so it
		 * needs them passed in, like the other gallery dialogs.
		 */
		style: string;
		photos: ClientPhoto[];
		onimageerror: () => void;
		favourites?: Favourites | null;
		onfavourite?: (photo: ClientPhoto) => void;
		/** Where to download a photo's original, when the album allows it. */
		downloadHref?: ((photo: ClientPhoto) => string) | null;
		/** Paid downloads (step 27): the visitor's basket and the price of one photo. */
		basket?: Basket | null;
		photoPricePence?: number | null;
		/** What this browser has bought (step 28): bought photos offer their download. */
		purchases?: Purchases | null;
		/** Prints (step 32): opens the print panel for a photo; null when prints are off. */
		onprint?: ((photo: ClientPhoto) => void) | null;
		/** Said after a print is added to the basket. */
		printNotice?: string;
	};
	let {
		style,
		photos,
		onimageerror,
		favourites = null,
		onfavourite = () => {},
		downloadHref = null,
		basket = null,
		photoPricePence = null,
		purchases = null,
		onprint = null,
		printNotice = ''
	}: Props = $props();

	let index = $state<number | null>(null);
	let dialog = $state<HTMLDialogElement>();
	const current = $derived(index === null ? null : (photos[index] ?? null));
	const boughtHref = $derived(current ? (purchases?.href(current.id) ?? null) : null);

	export function open(photo: ClientPhoto) {
		index = photos.indexOf(photo);
		if (!dialog?.open) dialog?.showModal();
	}
	// Un-hearting the last photo while showing only favourites leaves nothing to show.
	$effect(() => {
		if (index !== null && photos.length === 0) dialog?.close();
		else if (index !== null && index >= photos.length) index = photos.length - 1;
	});
	function step(by: number) {
		if (index === null) return;
		index = (index + by + photos.length) % photos.length;
	}
	function onkeydown(event: KeyboardEvent) {
		if (event.key === 'ArrowRight') step(1);
		if (event.key === 'ArrowLeft') step(-1);
	}
</script>

<dialog
	bind:this={dialog}
	{style}
	class="viewer"
	aria-label={current?.filename ?? 'Photo'}
	closedby="any"
	onclose={() => (index = null)}
	{onkeydown}
>
	{#if current}
		{#if current.previewUrl === null}
			<div class="file"><FileTile filename={current.filename} /></div>
		{:else}
			<img
				src={current.previewUrl}
				alt={current.waiting ? `${current.filename} (preparing)` : current.filename}
				onerror={onimageerror}
			/>
		{/if}
		<div class="controls">
			<button type="button" onclick={() => step(-1)}>Previous</button>
			<span>{(index ?? 0) + 1} of {photos.length}</span>
			<button type="button" onclick={() => step(1)}>Next</button>
			{#if downloadHref && current.downloadable}
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the page passes a resolve()d API path -->
				<a class="download" href={downloadHref(current)} download={current.filename}>
					Download<span class="visually-hidden"> {current.filename}</span>
				</a>
			{/if}
			{#if boughtHref && current}
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- the order's download address from the server -->
				<a class="download" href={boughtHref} download={current.filename}>
					Bought · Download<span class="visually-hidden"> {current.filename}</span>
				</a>
			{:else if basket && photoPricePence !== null && current.downloadable}
				{#if basket.wholeAlbum}
					<span class="in-basket">In your basket with the whole album</span>
				{:else}
					<button
						type="button"
						class="buy"
						aria-pressed={basket.has(current.id)}
						onclick={() => basket.toggle(current.id)}
					>
						{basket.has(current.id)
							? 'In basket'
							: `Add to basket · ${formatPrice(photoPricePence)}`}
						<span class="visually-hidden"> {current.filename}</span>
					</button>
				{/if}
			{/if}
			{#if onprint && current.printable}
				<button type="button" class="buy" onclick={() => onprint(current)}>
					Order a print<span class="visually-hidden"> of {current.filename}</span>
				</button>
			{/if}
			{#if favourites}
				<HeartButton
					variant="plain"
					pressed={favourites.has(current.id)}
					filename={current.filename}
					onclick={() => onfavourite(current)}
				/>
			{/if}
			<button type="button" onclick={() => dialog?.close()}>Close</button>
			{#if onprint}<p class="notice" role="status">{printNotice}</p>{/if}
		</div>
	{/if}
</dialog>

<style>
	.viewer {
		width: 100vw;
		max-width: none;
		height: 100dvh;
		max-height: none;
		margin: 0;
		padding: 0;
		border: 0;
		background: var(--g-bg);
		color: var(--g-fg);
		font-family: var(--g-body);
	}
	.viewer::backdrop {
		background: var(--g-bg);
	}
	/* The photo takes whatever height the controls leave: they wrap to more rows on phones. */
	.viewer[open] {
		display: flex;
		flex-direction: column;
	}
	img {
		display: block;
		flex: 1 1 auto;
		width: 100%;
		min-height: 0;
		object-fit: contain;
	}
	/* A file without a preview: its type and name, in a square in the middle. */
	.file {
		display: grid;
		flex: 1 1 auto;
		place-items: center;
		min-height: 0;
	}
	.file :global(.file-tile) {
		inline-size: min(60vmin, 320px);
		block-size: min(60vmin, 320px);
		border-radius: var(--g-radius, 0);
		font-size: 1.25rem;
	}
	.controls {
		display: flex;
		flex-wrap: wrap;
		gap: 8px 16px;
		align-items: center;
		justify-content: center;
		flex: none;
		min-height: 72px;
		padding: 8px 8px max(8px, env(safe-area-inset-bottom));
	}
	button,
	.download {
		display: inline-flex;
		align-items: center;
		box-sizing: border-box;
		min-height: 44px;
		padding: 0 18px;
		border: 1px solid var(--g-line);
		border-radius: 999px;
		background: transparent;
		color: var(--g-fg);
		font: inherit;
		cursor: pointer;
	}
	.download {
		text-decoration: none;
	}
	.buy[aria-pressed='true'] {
		border-color: var(--g-fg);
		font-weight: 600;
	}
	.in-basket {
		color: var(--g-muted);
	}
	.notice {
		flex-basis: 100%;
		margin: 0;
		text-align: center;
	}
	.notice:empty {
		display: none;
	}
	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	button:focus-visible,
	.download:focus-visible {
		outline: 3px solid var(--g-fg);
		outline-offset: 2px;
	}
</style>

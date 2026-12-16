<script lang="ts">
	import type { Basket } from '#lib/gallery/basket.svelte.ts';
	import type { Favourites } from '#lib/gallery/favourites.svelte.ts';
	import type { ClientPhoto } from '#lib/gallery/photos.svelte.ts';
	import { formatPrice } from '#lib/prices.ts';
	import { plural } from '#lib/format.ts';

	// The client's basket (step 27): the photos chosen, or the whole album, with prices and the
	// total. In the gallery's own colours. Paying arrives with checkout (step 28).

	type Props = {
		/** The gallery's colour and font variables. */
		style: string;
		basket: Basket;
		photos: ClientPhoto[];
		albumPricePence: number | null;
		favourites?: Favourites | null;
	};
	let { style, basket, photos, albumPricePence, favourites = null }: Props = $props();

	let dialog = $state<HTMLDialogElement>();

	export function open() {
		dialog?.showModal();
		// Takes out photos no longer in the gallery.
		void basket.refresh();
	}

	const byId = $derived(new Map(photos.map((p) => [p.id, p])));
	const quote = $derived(basket.quote(photos.map((p) => p.id)));
	const favouritesToAdd = $derived(
		favourites && !basket.wholeAlbum
			? photos.filter((p) => favourites.has(p.id) && !basket.photoIds.has(p.id))
			: []
	);
</script>

<dialog bind:this={dialog} {style} aria-labelledby="basket-title" closedby="any">
	<h2 id="basket-title">Your basket</h2>

	{#if basket.wholeAlbum && albumPricePence !== null}
		<div class="line whole">
			<span class="name">
				The whole album <span class="muted">({plural(photos.length, 'photo')})</span>
			</span>
			<span class="price">{formatPrice(albumPricePence)}</span>
		</div>
		<button type="button" class="link" onclick={() => basket.setWholeAlbum(false)}>
			Choose single photos instead
		</button>
	{:else if quote.lines.length === 0}
		<p class="muted">Your basket is empty. Open a photo and choose Add to basket.</p>
	{:else}
		<ul>
			{#each quote.lines as line (line.kind === 'photo' ? line.photoId : 'album')}
				{#if line.kind === 'photo'}
					{@const photo = byId.get(line.photoId)}
					<li class="line">
						{#if photo}<img src={photo.thumbUrl} alt="" width="56" height="56" />{/if}
						<span class="name">{photo?.filename ?? 'Photo'}</span>
						<span class="price">{formatPrice(line.pence)}</span>
						<button type="button" class="remove" onclick={() => basket.remove(line.photoId)}>
							Remove<span class="visually-hidden"> {photo?.filename ?? 'photo'}</span>
						</button>
					</li>
				{/if}
			{/each}
		</ul>
	{/if}

	{#if quote.albumCheaper && albumPricePence !== null}
		<div class="hint">
			<p>
				The whole album is {formatPrice(albumPricePence)}, no more than these
				{plural(quote.lines.length, 'photo')}.
			</p>
			<button type="button" class="small" onclick={() => basket.setWholeAlbum(true)}>
				Get the whole album
			</button>
		</div>
	{/if}

	{#if favouritesToAdd.length}
		<button
			type="button"
			class="small"
			onclick={() => basket.addAll(favouritesToAdd.map((p) => p.id))}
		>
			Add your favourites ({favouritesToAdd.length})
		</button>
	{/if}

	<p class="status" role="status">{basket.message}</p>

	<div class="total">
		<span>Total</span>
		<strong>{formatPrice(quote.totalPence)}</strong>
	</div>
	<p class="muted">Checkout opens soon.</p>

	<div class="actions">
		<button type="button" onclick={() => dialog?.close()}>Close</button>
	</div>
</dialog>

<style>
	dialog {
		box-sizing: border-box;
		width: min(520px, calc(100vw - 32px));
		max-height: calc(100dvh - 32px);
		padding: 24px;
		border: 1px solid var(--g-line);
		border-radius: min(var(--g-radius), 12px);
		background: var(--g-bg);
		color: var(--g-fg);
		font-family: var(--g-body);
		font-size: 15px;
		line-height: 1.5;
	}
	dialog::backdrop {
		background: rgb(0 0 0 / 0.5);
	}
	h2 {
		margin: 0 0 16px;
		font-family: var(--g-heading);
		font-size: 24px;
		font-weight: 400;
	}
	p {
		margin: 0 0 12px;
	}
	.muted {
		color: var(--g-muted);
	}
	ul {
		display: grid;
		gap: 8px;
		max-height: min(45vh, 420px);
		margin: 0 0 16px;
		padding: 0;
		overflow-y: auto;
		list-style: none;
	}
	.line {
		display: flex;
		gap: 12px;
		align-items: center;
		min-height: 56px;
	}
	.whole {
		margin-bottom: 8px;
	}
	.line img {
		flex: none;
		width: 56px;
		height: 56px;
		border-radius: min(var(--g-radius), 6px);
		object-fit: cover;
	}
	.name {
		flex: 1;
		min-width: 0;
		overflow-wrap: anywhere;
	}
	.price {
		white-space: nowrap;
	}
	.hint {
		margin: 0 0 16px;
		padding: 12px 16px;
		border: 1px solid var(--g-line);
		border-radius: min(var(--g-radius), 10px);
	}
	.hint p {
		margin-bottom: 8px;
	}
	.total {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		margin: 16px 0 4px;
		padding-top: 16px;
		border-top: 1px solid var(--g-line);
		font-size: 17px;
	}
	.status:empty {
		display: none;
	}
	.actions {
		display: flex;
		justify-content: flex-end;
		margin-top: 16px;
	}
	button {
		min-height: 44px;
		padding: 0 18px;
		border: 1px solid var(--g-line);
		border-radius: 999px;
		background: transparent;
		color: var(--g-fg);
		font: inherit;
		cursor: pointer;
	}
	.remove {
		flex: none;
		padding: 0 14px;
	}
	.link {
		min-height: 44px;
		padding: 0;
		border: 0;
		text-decoration: underline;
	}
	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	button:focus-visible {
		outline: 3px solid var(--g-fg);
		outline-offset: 2px;
	}
</style>

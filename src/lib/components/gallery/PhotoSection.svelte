<script lang="ts">
	import { columnsFor, justifiedRows, masonryColumns, rowHeightFor } from '#lib/design/grid.ts';
	import type { GalleryDesign } from '#lib/design/schema.ts';
	import type { Favourites } from '#lib/gallery/favourites.svelte.ts';
	import type { ClientPhoto } from '#lib/gallery/photos.svelte.ts';
	import FileTile from '../FileTile.svelte';
	import HeartButton from './HeartButton.svelte';

	// One section's photos in the design's layout: an even grid (cropped tiles), masonry
	// columns or justified rows (neither crops). Layouts come from stored photo sizes.

	type Props = {
		photos: ClientPhoto[];
		design: GalleryDesign;
		/** The section's width in px: measured in the browser, guessed on the server. */
		width: number;
		onopen: (photo: ClientPhoto) => void;
		onimageerror: () => void;
		/** Hearts on each photo, when the album has favourites on. */
		favourites?: Favourites | null;
		onfavourite?: (photo: ClientPhoto) => void;
	};
	let {
		photos,
		design,
		width,
		onopen,
		onimageerror,
		favourites = null,
		onfavourite = () => {}
	}: Props = $props();

	const columns = $derived(columnsFor(design.columns, width));
	const tileWidth = $derived((width - design.gap * (columns - 1)) / columns);
	const masonry = $derived(
		design.grid === 'masonry' && design.masonryDirection === 'columns'
			? masonryColumns(photos, columns, design.gap / Math.max(tileWidth, 1))
			: []
	);
	const rows = $derived(
		design.grid === 'masonry' && design.masonryDirection === 'rows'
			? justifiedRows(photos, width, rowHeightFor(design.photoHeight, width), design.gap)
			: []
	);
	const fullRow = (i: number) => i < rows.length - 1;

	/** The thumbnail is 800 px on its long edge; the preview 2560. */
	const thumbWidth = (p: ClientPhoto) => Math.round((p.width * 800) / Math.max(p.width, p.height));
	const srcset = (p: ClientPhoto) => `${p.thumbUrl} ${thumbWidth(p)}w, ${p.previewUrl} ${p.width}w`;
</script>

{#snippet tile(photo: ClientPhoto, shown: number, cropped: boolean)}
	<figure class="tile">
		<button
			type="button"
			onclick={() => onopen(photo)}
			aria-label="Open {photo.filename}{photo.waiting ? ' (preparing)' : ''}"
		>
			{#if photo.thumbUrl === null}
				<FileTile filename={photo.filename} showName={!design.showFilenames} class="file" />
			{:else}<img
					src={photo.thumbUrl}
					srcset={photo.waiting ? undefined : srcset(photo)}
					sizes="{Math.ceil(shown)}px"
					alt=""
					width={photo.width}
					height={photo.height}
					class:cropped
					loading="lazy"
					decoding="async"
					onerror={onimageerror}
				/>{/if}
		</button>
		{#if photo.waiting}<span class="preparing" aria-hidden="true">Preparing</span>{/if}
		{#if favourites}
			<div class="heart">
				<HeartButton
					pressed={favourites.has(photo.id)}
					filename={photo.filename}
					onclick={() => onfavourite(photo)}
				/>
			</div>
		{/if}
		{#if design.showFilenames}<figcaption>{photo.filename}</figcaption>{/if}
	</figure>
{/snippet}

{#if design.grid === 'even'}
	<div class="even" style:grid-template-columns="repeat({columns}, minmax(0, 1fr))">
		{#each photos as photo (photo.id)}{@render tile(photo, tileWidth, true)}{/each}
	</div>
{:else if design.masonryDirection === 'columns'}
	<div class="columns">
		{#each masonry as column, c (c)}
			<div class="column">
				{#each column as i (photos[i].id)}{@render tile(photos[i], tileWidth, false)}{/each}
			</div>
		{/each}
	</div>
{:else}
	<div class="rows">
		{#each rows as row, r (r)}
			<div class="row" style:height={design.showFilenames ? null : `${row.height}px`}>
				{#each row.items as i (photos[i].id)}
					{@const ratio = photos[i].width / photos[i].height}
					<div
						class="cell"
						style:flex={fullRow(r) ? `${ratio} ${ratio} 0` : `0 0 ${ratio * row.height}px`}
						style:--h="{row.height}px"
					>
						{@render tile(photos[i], ratio * row.height, true)}
					</div>
				{/each}
			</div>
		{/each}
	</div>
{/if}

<style>
	.even {
		display: grid;
		gap: var(--g-gap);
	}
	.columns {
		display: flex;
		gap: var(--g-gap);
		align-items: flex-start;
	}
	.column {
		display: flex;
		flex: 1 1 0;
		flex-direction: column;
		gap: var(--g-gap);
		min-width: 0;
	}
	.rows {
		display: flex;
		flex-direction: column;
		gap: var(--g-gap);
	}
	.row {
		display: flex;
		gap: var(--g-gap);
	}
	.cell {
		min-width: 0;
	}
	.cell img,
	.cell :global(.file) {
		height: var(--h);
	}
	/* A file without a preview (step 1 of file types): square, or the even grid's shape. */
	.tile :global(.file) {
		aspect-ratio: 1;
		color: var(--g-fg);
	}
	.even :global(.file) {
		aspect-ratio: 4 / 5;
	}
	.tile {
		position: relative;
		margin: 0;
	}
	.heart {
		position: absolute;
		top: 8px;
		right: 8px;
	}
	button {
		display: block;
		width: 100%;
		padding: 0;
		border: 0;
		border-radius: var(--g-radius);
		overflow: hidden;
		background: var(--g-soft);
		cursor: zoom-in;
	}
	button:focus-visible {
		outline: 3px solid var(--g-fg);
		outline-offset: 2px;
	}
	img {
		display: block;
		width: 100%;
		height: auto;
	}
	.even img {
		aspect-ratio: 4 / 5;
		object-fit: cover;
	}
	.cropped {
		object-fit: cover;
	}
	figcaption {
		overflow: hidden;
		padding-top: 6px;
		color: var(--g-muted);
		font-size: 13px;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	/* A watermarked copy still being made (step 19): a plain tile, never the clean photo. */
	/* Over the tile's top-left corner, clear of the heart and any filename caption. */
	.preparing {
		pointer-events: none;
		position: absolute;
		top: 12px;
		left: 12px;
		font-size: 0.8125rem;
		color: #4a4743;
	}
</style>

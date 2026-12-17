<script lang="ts">
	import { fileTypeLabel } from '#lib/files.ts';

	// Stands in for the picture of a file the browser could not make a preview of (any file
	// may be uploaded, 17 Dec 2026): its type and name. Fills its box; the parent sets the
	// size and shape. Colours follow the text colour, so it suits admin pages and galleries.

	type Props = { filename: string; class?: string; showName?: boolean };
	let { filename, class: className = '', showName = true }: Props = $props();
	const type = $derived(fileTypeLabel(filename));
</script>

<div class="file-tile {className}" role="img" aria-label="{filename}, a {type} file">
	<svg viewBox="0 0 24 24" aria-hidden="true">
		<path d="M6 2.75h8.5L19.25 7.5V21.25H6z" />
		<path d="M14.5 2.75V7.5h4.75" />
	</svg>
	<span class="type">{type}</span>
	{#if showName}<span class="name">{filename}</span>{/if}
</div>

<style>
	.file-tile {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: 4px;
		inline-size: 100%;
		block-size: 100%;
		padding: 10px;
		box-sizing: border-box;
		overflow: hidden;
		text-align: center;
		color: inherit;
		background: color-mix(in srgb, currentColor 6%, transparent);
		border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
	}
	svg {
		inline-size: 32%;
		max-inline-size: 56px;
		min-inline-size: 20px;
		fill: none;
		stroke: currentColor;
		stroke-width: 1.25;
		stroke-linejoin: round;
		opacity: 0.6;
	}
	.type {
		font-weight: 600;
		font-size: 0.8125rem;
		letter-spacing: 0.04em;
	}
	.name {
		max-inline-size: 100%;
		font-size: 0.75rem;
		opacity: 0.75;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>

<script lang="ts">
	// The favourite toggle: a heart, filled when the photo is a favourite. "overlay" sits on a
	// photo (a dark disc, as in the mockups); "plain" sits in the gallery's own colours.

	type Props = {
		pressed: boolean;
		filename: string;
		variant?: 'overlay' | 'plain';
		onclick: () => void;
	};
	let { pressed, filename, variant = 'overlay', onclick }: Props = $props();
</script>

<button
	type="button"
	class={variant}
	aria-pressed={pressed}
	aria-label="Favourite {filename}"
	{onclick}
>
	<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
		<path
			d="M12 20s-8-4.8-8-11a4.4 4.4 0 0 1 8-2.5A4.4 4.4 0 0 1 20 9c0 6.2-8 11-8 11z"
			fill={pressed ? 'currentColor' : 'none'}
			stroke="currentColor"
			stroke-width="1.6"
		/>
	</svg>
</button>

<style>
	button {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 44px;
		height: 44px;
		padding: 0;
		border: 0;
		border-radius: 50%;
		cursor: pointer;
	}
	.overlay {
		background: rgb(0 0 0 / 0.55);
		color: #fff;
	}
	.plain {
		border: 1px solid var(--g-line);
		background: transparent;
		color: var(--g-fg);
	}
	button:focus-visible {
		outline: 3px solid var(--g-fg);
		outline-offset: 2px;
	}
	.overlay:focus-visible {
		outline-color: #fff;
		box-shadow: 0 0 0 5px rgb(0 0 0 / 0.55);
	}
</style>

<script lang="ts">
	import type { Snippet } from 'svelte';
	import type { HTMLButtonAttributes } from 'svelte/elements';

	type Props = HTMLButtonAttributes & {
		variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
		busy?: boolean;
		wide?: boolean;
		children: Snippet;
	};
	let {
		variant = 'secondary',
		busy = false,
		wide = false,
		type = 'button',
		disabled,
		children,
		...rest
	}: Props = $props();
</script>

<button
	{type}
	class="button {variant}"
	class:wide
	disabled={disabled || busy}
	aria-busy={busy || undefined}
	{...rest}
>
	{@render children()}
</button>

<style>
	.button {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		gap: 8px;
		min-height: 44px;
		padding: 0 20px;
		border-radius: 999px;
		border: 1px solid var(--line);
		background: var(--bg);
		color: var(--fg);
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.button:hover:not(:disabled) {
		background: var(--soft);
	}
	.primary {
		background: var(--fg);
		border-color: var(--fg);
		color: var(--bg);
	}
	.primary:hover:not(:disabled) {
		background: var(--fg);
		opacity: 0.88;
	}
	.quiet {
		border-color: transparent;
		background: transparent;
		padding: 0 12px;
	}
	.danger {
		color: var(--danger);
	}
	.wide {
		width: 100%;
	}
	.button:disabled {
		opacity: 0.55;
		cursor: default;
	}
	[aria-busy='true'] {
		cursor: progress;
	}
</style>

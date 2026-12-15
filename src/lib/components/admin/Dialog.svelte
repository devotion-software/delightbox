<script lang="ts">
	import type { Snippet } from 'svelte';

	// A modal dialog with a heading. The parent opens and closes it with bind:open.
	let {
		title,
		open = $bindable(false),
		wide = false,
		children
	}: {
		title: string;
		open?: boolean;
		wide?: boolean;
		children: Snippet<[close: () => void]>;
	} = $props();
	let dialog = $state<HTMLDialogElement>();
	const headingId = $props.id();

	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) dialog.showModal();
		if (!open && dialog.open) dialog.close();
	});

	const close = () => (open = false);
</script>

<dialog bind:this={dialog} class:wide aria-labelledby={headingId} closedby="any" onclose={close}>
	<h2 id={headingId}>{title}</h2>
	{@render children(close)}
</dialog>

<style>
	dialog {
		width: min(480px, calc(100vw - 32px));
		padding: 24px;
		border: 1px solid var(--line);
		border-radius: 16px;
		background: var(--bg);
		color: var(--fg);
	}
	dialog.wide {
		width: min(880px, calc(100vw - 32px));
	}
	dialog::backdrop {
		background: rgb(0 0 0 / 0.45);
	}
</style>

<script lang="ts">
	import type { Snippet } from 'svelte';

	// role="alert" for errors so screen readers announce them at once; status for the rest.
	let { kind = 'info', children }: { kind?: 'info' | 'error' | 'ok'; children: Snippet } = $props();
</script>

<div class="notice {kind}" role={kind === 'error' ? 'alert' : 'status'}>
	{@render children()}
</div>

<style>
	.notice {
		padding: 12px 16px;
		border-radius: 12px;
		background: var(--soft);
	}
	.error {
		background: var(--danger-soft);
		color: var(--danger);
	}
	.ok {
		background: var(--ok-soft);
	}
	.notice :global(p:last-child) {
		margin: 0;
	}
</style>

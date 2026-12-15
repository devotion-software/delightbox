<script lang="ts">
	import { resolve } from '$app/paths';
	import type { Snippet } from 'svelte';

	// The centred column used by sign-in, sign-up and the passkey offer.
	let { appName, children }: { appName: string; children: Snippet } = $props();
</script>

<div class="page">
	<header><a href={resolve('/')} class="brand">{appName}</a></header>
	<main class="panel">
		{@render children()}
	</main>
</div>

<style>
	.page {
		display: grid;
		grid-template-rows: auto 1fr;
		min-height: 100vh;
	}
	header {
		padding: 8px 24px;
		border-bottom: 1px solid var(--line);
	}
	.brand {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		font-weight: 700;
		text-decoration: none;
	}
	.panel {
		width: 100%;
		max-width: 420px;
		margin: 0 auto;
		padding: 48px 24px;
	}
</style>

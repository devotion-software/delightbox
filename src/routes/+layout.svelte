<script lang="ts">
	import favicon from '#lib/assets/favicon.svg';
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<!-- The Delightbox icon (devotion-assets), on every page but galleries whose photographer
	     added their own (the gallery page sets that one). -->
	{#if !page.data.galleryIcon}
		<link rel="icon" href={favicon} type="image/svg+xml" />
		<link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png" />
		<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
	{/if}
	<link rel="manifest" href="/manifest.webmanifest" />
</svelte:head>

{@render children()}

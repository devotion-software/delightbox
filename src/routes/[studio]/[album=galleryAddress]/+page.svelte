<script lang="ts">
	import GalleryView from '#lib/components/gallery/GalleryView.svelte';
	import { GalleryPhotos } from '#lib/gallery/photos.svelte.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	// The page's data only changes on navigation, which remounts this component.
	// svelte-ignore state_referenced_locally
	const gallery = data.gallery;
	// svelte-ignore state_referenced_locally
	const store = data.photos && gallery ? new GalleryPhotos(gallery.key, data.photos) : null;

	$effect(() => store?.start());

	// Photo area width before measuring: a phone, or a computer with or without a side column.
	const initialWidth = $derived(data.phone ? 366 : gallery?.design.menu === 'side' ? 900 : 1232);
</script>

<svelte:head>
	<title>{gallery ? `${gallery.title} · ${gallery.studio.name}` : 'Protected gallery'}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

{#if data.locked}
	<main class="locked">
		<h1>This gallery is protected</h1>
		<p>Opening protected galleries is not available yet. Please ask your photographer.</p>
	</main>
{:else if gallery && store}
	<GalleryView
		design={gallery.design}
		{gallery}
		photos={store.photos}
		{initialWidth}
		onimageerror={() => store.imageFailed()}
	/>
{/if}

<style>
	:global(body) {
		margin: 0;
	}
	.locked {
		max-width: 480px;
		margin: 0 auto;
		padding: 64px 16px;
		font-family: system-ui, sans-serif;
		text-align: center;
	}
</style>

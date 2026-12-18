<script lang="ts">
	import { page } from '$app/state';
	import PortfolioView from '#lib/components/portfolio/PortfolioView.svelte';
	import type { PageProps } from './$types';

	// The public portfolio (18 Dec 2026), drawn by the same component as the Portfolio
	// screen's live preview.

	let { data }: PageProps = $props();

	const intro = $derived(data.settings.intro.trim().split(/\n{2,}/)[0] ?? '');
</script>

<svelte:head>
	<title>{data.studio.name}</title>
	{#if intro}<meta name="description" content={intro.slice(0, 160)} />{/if}
	<meta property="og:title" content={data.studio.name} />
	{#if !data.indexable}<meta name="robots" content="noindex" />{/if}
	{#if data.galleryIcon}
		<link rel="icon" href={data.galleryIcon} type="image/png" />
		<link rel="apple-touch-icon" href={data.galleryIcon} />
	{/if}
</svelte:head>

<PortfolioView
	studio={data.studio}
	settings={data.settings}
	fonts={data.fonts}
	albums={data.albums}
	categories={data.categories}
	selectedId={page.url.searchParams.get('category')}
	filterHref={(id: string | null) =>
		id ? `${page.url.pathname}?category=${id}` : page.url.pathname}
	preview={data.preview}
/>

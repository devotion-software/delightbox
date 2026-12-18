<script module lang="ts">
	export type PortfolioAlbum = {
		id: string;
		title: string;
		shootDate: string | null;
		/** The gallery's address. Null in the preview: cards do not open. */
		path: string | null;
		locked: boolean;
		cover: { url: string; focalX: number; focalY: number } | null;
	};
</script>

<script lang="ts">
	import { fontFaces, fontPreloads, type UploadedFonts } from '#lib/design/fonts.ts';
	import { styleAttr } from '#lib/design/css.ts';
	import { formatDate } from '#lib/format.ts';
	import { contactLinks, portfolioVars } from '#lib/portfolio/css.ts';
	import type { PortfolioSettings } from '#lib/portfolio/schema.ts';

	// A portfolio as visitors see it (18 Dec 2026): the public page at /{studio}, and the live
	// preview on Account → Portfolio. Every style value comes from checked settings
	// (portfolio/css.ts); the intro and titles are text, shown escaped.

	type Props = {
		studio: { name: string; logo: { url: string; width: number; height: number } | null };
		settings: PortfolioSettings;
		fonts: UploadedFonts;
		albums: PortfolioAlbum[];
		categories: { id: string; name: string; albumIds: string[] }[];
		/** The chosen category filter, and the address of each filter (null: All). */
		selectedId: string | null;
		/** Public page: each filter is a link to this address. */
		filterHref?: (categoryId: string | null) => string;
		/** Preview: filters are buttons that call this instead. */
		onfilter?: (categoryId: string | null) => void;
		/** The owner's preview while the portfolio is off (public page only). */
		preview?: boolean;
		/** In the editor: fills its frame rather than the window. */
		framed?: boolean;
	};
	let {
		studio,
		settings: s,
		fonts,
		albums,
		categories,
		selectedId,
		filterHref = () => '',
		onfilter,
		preview = false,
		framed = false
	}: Props = $props();

	const style = $derived(styleAttr(portfolioVars(s, fonts)));
	const faces = $derived(fontFaces(s, fonts));
	const contacts = $derived(contactLinks(s.contact));
	const selected = $derived(categories.find((c) => c.id === selectedId) ?? null);
	const shown = $derived(
		selected ? albums.filter((a) => selected.albumIds.includes(a.id)) : albums
	);
	const intro = $derived(s.intro.trim() ? s.intro.trim().split(/\n{2,}/) : []);
</script>

<svelte:head>
	{#each fontPreloads(s, fonts) as font (font.href)}
		<link rel="preload" as="font" type={font.type} href={font.href} crossorigin="anonymous" />
	{/each}
	<!-- Our own @font-face rules for the chosen fonts: no photographer text in here. -->
	<!-- eslint-disable-next-line svelte/no-at-html-tags -->
	{@html `<style>${faces}</style>`}
</svelte:head>

<div class="portfolio" class:framed {style}>
	{#if preview}
		<p class="preview" role="status">Only you can see this: your portfolio is switched off.</p>
	{/if}

	<header>
		{#if studio.logo}
			<svelte:element this={framed ? 'h2' : 'h1'} class="name">
				<img
					class="logo"
					src={studio.logo.url}
					width={studio.logo.width}
					height={studio.logo.height}
					alt={studio.name}
				/>
			</svelte:element>
		{:else}
			<svelte:element this={framed ? 'h2' : 'h1'} class="name">{studio.name}</svelte:element>
		{/if}
		{#each intro as paragraph, i (i)}
			<p class="intro">{paragraph}</p>
		{/each}
		{#if contacts.length}
			<!-- eslint-disable svelte/no-navigation-without-resolve -- mailto, tel and outside links, built in portfolio/css.ts -->
			<ul class="contact" aria-label="Contact">
				{#each contacts as c (c.kind)}
					<li>
						<a
							href={c.href}
							rel={c.kind === 'email' || c.kind === 'phone' ? undefined : 'noopener noreferrer'}
						>
							{c.text}
						</a>
					</li>
				{/each}
			</ul>
			<!-- eslint-enable svelte/no-navigation-without-resolve -->
		{/if}
	</header>

	<svelte:element this={framed ? 'div' : 'main'}>
		{#if categories.length}
			<nav class="filters" aria-label="Categories">
				{#each [{ id: null, name: 'All' }, ...categories] as c (c.id ?? 'all')}
					{@const current = (selected?.id ?? null) === c.id}
					{#if onfilter}
						<button type="button" aria-pressed={current} onclick={() => onfilter(c.id)}>
							{c.name}
						</button>
					{:else}
						<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- this page's own address, with a filter -->
						<a href={filterHref(c.id)} aria-current={current ? 'page' : undefined}>{c.name}</a>
					{/if}
				{/each}
			</nav>
		{/if}

		{#if shown.length}
			<ul class="albums" aria-label={selected ? `Albums in ${selected.name}` : 'Albums'}>
				{#each shown as album, i (album.id)}
					<li>
						<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- a gallery's public address, from the server -->
						<svelte:element this={album.path ? 'a' : 'div'} class="card" href={album.path}>
							<span class="cover">
								{#if album.cover}
									<img
										src={album.cover.url}
										alt=""
										loading={i < 6 ? 'eager' : 'lazy'}
										style="object-position: {album.cover.focalX}% {album.cover.focalY}%"
									/>
								{/if}
							</span>
							<span class="title">{album.title}</span>
							{#if album.shootDate || album.locked}
								<span class="meta">
									{[
										album.shootDate ? formatDate(album.shootDate) : null,
										album.locked ? 'Private' : null
									]
										.filter(Boolean)
										.join(' · ')}
								</span>
							{/if}
						</svelte:element>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="empty">No albums to show yet.</p>
		{/if}
	</svelte:element>
</div>

<style>
	.portfolio {
		container-type: inline-size;
		min-height: 100vh;
		padding: clamp(24px, 6vw, 72px) clamp(16px, 5vw, 64px);
		background: var(--p-bg);
		color: var(--p-fg);
		font-family: var(--p-body);
	}
	.preview {
		max-width: 1200px;
		margin: 0 auto 24px;
		padding: 12px 16px;
		border: 1px dashed var(--p-line);
		border-radius: 10px;
		color: var(--p-fg);
		background: var(--p-soft);
		text-align: center;
	}
	header,
	main {
		max-width: 1200px;
		margin: 0 auto;
	}
	header {
		display: grid;
		justify-items: var(--p-align);
		gap: 16px;
		margin-bottom: clamp(32px, 6vw, 64px);
		text-align: var(--p-align);
	}
	.framed {
		min-height: 100%;
	}
	.name {
		margin: 0;
		font-family: var(--p-heading);
		font-size: var(--p-title);
		font-weight: 400;
		line-height: 1.1;
	}
	.logo {
		display: block;
		max-width: min(320px, 70vw);
		max-height: 120px;
		width: auto;
		height: auto;
	}
	.intro {
		max-width: 60ch;
		margin: 0;
		color: var(--p-muted);
		line-height: 1.6;
		white-space: pre-line;
	}
	.contact {
		display: flex;
		flex-wrap: wrap;
		justify-content: var(--p-align);
		gap: 8px 20px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.contact a,
	.filters a,
	.filters button {
		color: var(--p-fg);
	}
	.contact a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		text-underline-offset: 3px;
	}
	.filters {
		display: flex;
		flex-wrap: wrap;
		justify-content: var(--p-align);
		gap: 8px;
		margin-bottom: 24px;
	}
	.filters a,
	.filters button {
		display: inline-flex;
		background: none;
		font: inherit;
		cursor: pointer;
		align-items: center;
		min-height: 44px;
		padding: 0 16px;
		border: 1px solid var(--p-line);
		border-radius: 999px;
		text-decoration: none;
	}
	.filters a[aria-current='page'],
	.filters button[aria-pressed='true'] {
		border-color: var(--p-accent);
		background: var(--p-accent);
		color: var(--p-on-accent);
	}
	/* Wraps, and lines up like the header when a row is not full. */
	.albums {
		--cols: var(--p-columns);
		display: flex;
		flex-wrap: wrap;
		justify-content: var(--p-align);
		gap: calc(var(--p-gap) + 16px) var(--p-gap);
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.albums li {
		width: calc((100% - (var(--cols) - 1) * var(--p-gap)) / var(--cols));
	}
	@container (max-width: 900px) {
		.albums {
			--cols: min(var(--p-columns), 2);
		}
	}
	@container (max-width: 560px) {
		.albums {
			--cols: 1;
		}
	}
	.card {
		display: grid;
		gap: 4px;
		color: inherit;
		text-decoration: none;
		text-align: var(--p-align);
	}
	.cover {
		display: block;
		aspect-ratio: var(--p-ratio);
		margin-bottom: 8px;
		overflow: hidden;
		border-radius: var(--p-radius);
		background: var(--p-soft);
	}
	.cover img {
		width: 100%;
		height: 100%;
		object-fit: cover;
		transition: transform 0.4s ease;
	}
	a.card:hover img {
		transform: scale(1.02);
	}
	a.card:focus-visible {
		outline: 2px solid var(--p-accent);
		outline-offset: 4px;
		border-radius: var(--p-radius);
	}
	.title {
		font-family: var(--p-heading);
		font-size: 1.25rem;
	}
	.meta,
	.empty {
		color: var(--p-muted);
		font-size: 0.9rem;
	}
	@media (prefers-reduced-motion: reduce) {
		.cover img {
			transition: none;
		}
	}
</style>

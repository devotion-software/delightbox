<script lang="ts">
	import { designVars, styleAttr } from '#lib/design/css.ts';
	import { fontFaces, fontPreloads, type UploadedFonts } from '#lib/design/fonts.ts';
	import type { BlockType, GalleryDesign } from '#lib/design/schema.ts';
	import { formatBytes, plural } from '#lib/format.ts';
	import type { Basket, PrintPrices } from '#lib/gallery/basket.svelte.ts';
	import type { Favourites } from '#lib/gallery/favourites.svelte.ts';
	import type { Purchases } from '#lib/gallery/purchases.svelte.ts';
	import { formatPrice } from '#lib/prices.ts';
	import BasketDialog from './BasketDialog.svelte';
	import type { ClientPhoto } from '#lib/gallery/photos.svelte.ts';
	import type { PrintLine } from '#lib/price-list.ts';
	import DownloadDialog from './DownloadDialog.svelte';
	import NameDialog from './NameDialog.svelte';
	import PrintPanel from './PrintPanel.svelte';
	import PhotoSection from './PhotoSection.svelte';
	import Viewer from './Viewer.svelte';

	// A client gallery drawn from its design: the blocks in their saved order (hidden ones left
	// out), a top or side menu, and the photos in the design's layout. The public page uses it;
	// the editor (step 12) will use it as its live preview.

	type Props = {
		design: GalleryDesign;
		gallery: {
			title: string;
			shootDate: string | null;
			studio: { name: string; logo?: { url: string; width: number; height: number } | null };
			cover: { previewUrl: string; focalX: number; focalY: number } | null;
			folders: { id: string; name: string }[];
			/** The photographer's uploaded fonts this design may use. */
			fonts?: UploadedFonts;
		};
		photos: ClientPhoto[];
		/** Width to lay photos out for before the browser measures (phones vs computers). */
		initialWidth: number;
		onimageerror?: () => void;
		/** The visitor's favourites; null when the album has them off. */
		favourites?: Favourites | null;
		/** Where to download a photo's original; null when downloads are off. */
		downloadHref?: ((photo: ClientPhoto) => string) | null;
		/** Where to download a zip of the album, a folder or the favourites; null when off. */
		zipHref?: ((choice: { folderId?: string; favourites?: boolean }) => string) | null;
		/** Where a visitor reports this gallery (step 24); none in the editor's preview. */
		reportHref?: string | null;
		/** Paid downloads (step 27): prices, and whether buying is open now. */
		sale?: {
			photoPricePence: number;
			albumPricePence: number | null;
			open: boolean;
			online: boolean;
		} | null;
		/** Print orders (step 32): sizes on sale, postage, and whether buying is open now. */
		prints?: (PrintPrices & { open: boolean; online: boolean }) | null;
		/** The visitor's basket; null when the album sells nothing. */
		basket?: Basket | null;
		/** What this browser has bought here (step 28). */
		purchases?: Purchases | null;
		/** The gallery's key, for checkout; none in the editor's preview. */
		galleryKey?: string | null;
	};
	let {
		design,
		gallery,
		photos: allPhotos,
		initialWidth,
		onimageerror = () => {},
		favourites = null,
		downloadHref = null,
		zipHref = null,
		reportHref = null,
		sale = null,
		prints = null,
		basket = null,
		purchases = null,
		galleryKey = null
	}: Props = $props();

	let basketDialog = $state<{ open: () => void }>();
	const buying = $derived((sale?.open || prints?.open) && basket && galleryKey ? basket : null);
	const printing = $derived(prints?.open && buying ? prints : null);

	// Prints (step 32): the panel opens over the viewer, or over the basket to change a print.
	let printPanel = $state<{ open: (photo: ClientPhoto, line?: PrintLine | null) => void }>();
	let printNotice = $state('');
	function orderPrint(photo: ClientPhoto) {
		printNotice = '';
		printPanel?.open(photo);
	}
	/** The first photo prints can be ordered of, if any (18 Dec 2026: set per file). */
	const firstPrintable = $derived(allPhotos.find((p) => p.printable) ?? null);
	/**
	 * "Order prints": the basket when it has prints, otherwise the first printable photo's
	 * print panel.
	 */
	function orderPrints() {
		if (buying?.prints.length) basketDialog?.open();
		else if (firstPrintable) {
			viewer?.open(firstPrintable);
			orderPrint(firstPrintable);
		}
	}
	function wholeAlbum() {
		buying?.setWholeAlbum(true);
		basketDialog?.open();
	}

	// "Favourites (n)" shows only the visitor's picks; pressing it again shows every photo.
	let onlyFavourites = $state(false);
	const photos = $derived(
		onlyFavourites && favourites ? allPhotos.filter((p) => favourites.has(p.id)) : allPhotos
	);

	let nameDialog = $state<{ ask: (photo: ClientPhoto) => void }>();
	function favourite(photo: ClientPhoto) {
		if (favourites?.toggle(photo.id) === 'name') nameDialog?.ask(photo);
	}

	// The zips on offer: the whole album, each folder, and the visitor's favourites.
	let downloadDialog = $state<{ open: () => void }>();
	const zips = $derived.by((): { label: string; detail: string; href: string }[] => {
		if (!zipHref || allPhotos.length === 0) return [];
		const option = (label: string, list: ClientPhoto[], href: string) => ({
			label,
			detail: `${plural(list.length, 'photo')} · ${formatBytes(list.reduce((n, p) => n + p.bytes, 0))}`,
			href
		});
		const options = [option('All photos', allPhotos, zipHref({}))];
		for (const f of gallery.folders) {
			const inFolder = allPhotos.filter((p) => p.folderId === f.id);
			if (inFolder.length) options.push(option(f.name, inFolder, zipHref({ folderId: f.id })));
		}
		const picked = favourites ? allPhotos.filter((p) => favourites.has(p.id)) : [];
		if (picked.length)
			options.push(option('Your favourites', picked, zipHref({ favourites: true })));
		return options;
	});

	const vars = $derived(styleAttr(designVars(design, gallery.fonts)));
	const faces = $derived(fontFaces(design, gallery.fonts));
	const justify = $derived(
		{ left: 'flex-start', center: 'center', right: 'flex-end' }[design.align]
	);

	const sections = $derived.by(() => {
		const loose = photos.filter((p) => !p.folderId);
		return [
			{ id: 'photos-loose', name: null as string | null, photos: loose },
			...gallery.folders.map((f) => ({
				id: `photos-${f.id}`,
				name: f.name,
				photos: photos.filter((p) => p.folderId === f.id)
			}))
		].filter((s) => s.photos.length > 0);
	});
	const named = $derived(sections.filter((s) => s.name !== null));

	const visible = (type: BlockType) => design.blocks.some((b) => b.type === type && b.visible);
	const side = $derived(design.menu === 'side');
	const cover = $derived(visible('cover') ? gallery.cover : null);
	// With a side menu the title lives in the side column, so it never goes on the cover.
	const titleOnCover = $derived(
		!!cover && !side && design.titlePosition === 'on-cover' && visible('title')
	);
	// In a side layout the title, menu and buttons move to the side column.
	const SIDE: BlockType[] = ['title', 'menu', 'buttons'];
	const order = $derived(design.blocks.filter((b) => b.visible).map((b) => b.type));
	const mainBlocks = $derived(
		order.filter((t) => !(side && SIDE.includes(t)) && !(t === 'title' && titleOnCover))
	);
	const sideBlocks = $derived(side ? order.filter((t) => SIDE.includes(t)) : []);
	// The studio name sits on the cover when the title does and the cover comes first.
	// A logo always sits in the header, so it is never placed over a photo.
	const studioOnCover = $derived(
		titleOnCover && !side && mainBlocks[0] === 'cover' && !gallery.studio.logo
	);

	const date = $derived(
		design.showDate && gallery.shootDate
			? new Date(`${gallery.shootDate}T00:00:00Z`).toLocaleDateString('en-GB', {
					day: 'numeric',
					month: 'long',
					year: 'numeric',
					timeZone: 'UTC'
				})
			: null
	);

	// Measured width of the photo area, for the layouts.
	let measured = $state<number>();
	const width = $derived(measured || initialWidth);

	// The menu marks the section in view.
	let current = $state<string | null>(null);
	let root = $state<HTMLElement>();
	$effect(() => {
		if (!root || named.length === 0) return;
		const seen: Record<string, boolean> = {};
		const observer = new IntersectionObserver(
			(entries) => {
				for (const e of entries) seen[e.target.id] = e.isIntersecting;
				const inView = sections.find((s) => seen[s.id])?.id;
				// Above the first section (back at the top), the first one is current.
				const first = root?.querySelector(`#${CSS.escape(sections[0].id)}`);
				const above = first ? first.getBoundingClientRect().top > innerHeight * 0.2 : false;
				current = inView ?? (above ? sections[0].id : current);
			},
			{ rootMargin: '-20% 0px -60% 0px' }
		);
		for (const s of sections) {
			const el = root.querySelector(`#${CSS.escape(s.id)}`);
			if (el) observer.observe(el);
		}
		return () => observer.disconnect();
	});

	let viewer = $state<{ open: (photo: ClientPhoto) => void }>();
</script>

<svelte:head>
	{#each fontPreloads(design, gallery.fonts) as font (font.href)}
		<link rel="preload" as="font" type={font.type} href={font.href} crossorigin="anonymous" />
	{/each}
	<!-- Our own @font-face rules for the design's fonts: no photographer text in here. -->
	<!-- eslint-disable-next-line svelte/no-at-html-tags -->
	{@html `<style>${faces}</style>`}
</svelte:head>

{#snippet title(onCover: boolean)}
	<div class="title" class:on-cover={onCover}>
		{#if date && !side}<p class="date">{date}</p>{/if}
		<h1>{gallery.title}</h1>
		{#if side && (date || design.showCounts)}
			<p class="meta">
				{[date, design.showCounts ? plural(allPhotos.length, 'photo') : null]
					.filter(Boolean)
					.join(' · ')}
			</p>
		{/if}
		{#if onCover && photos.length}<a class="view" href="#photos">View gallery</a>{/if}
	</div>
{/snippet}

{#snippet menu()}
	{#if named.length}
		<nav class="menu" aria-label="Sections">
			<ul>
				{#each sections as s (s.id)}
					<li>
						<a href="#{s.id}" aria-current={current === s.id ? 'true' : undefined}>
							<span>{s.name ?? 'Photos'}</span>
							{#if design.showCounts}<span class="count">{s.photos.length}</span>{/if}
						</a>
					</li>
				{/each}
			</ul>
		</nav>
	{/if}
{/snippet}

{#snippet block(type: BlockType)}
	{#if type === 'cover' && cover}
		<div class="cover" class:full={titleOnCover && !side}>
			<img
				src={cover.previewUrl}
				alt=""
				style:object-position="{cover.focalX}% {cover.focalY}%"
				fetchpriority="high"
			/>
			{#if titleOnCover}
				<div class="cover-text">
					{#if studioOnCover}<p class="studio">{gallery.studio.name}</p>{/if}
					{@render title(true)}
				</div>
			{/if}
		</div>
	{:else if type === 'title'}
		{@render title(false)}
	{:else if type === 'welcome' && design.welcomeMessage.trim()}
		<div class="welcome">
			{#each design.welcomeMessage.trim().split(/\n\s*\n/) as para, i (i)}<p>{para}</p>{/each}
		</div>
	{:else if type === 'menu'}
		{@render menu()}
	{:else if type === 'photos'}
		<div class="photos" id="photos" bind:clientWidth={measured}>
			{#if photos.length === 0}
				<p class="empty">
					{onlyFavourites
						? 'You have no favourites yet. Tap the heart on a photo to add it.'
						: 'There are no photos in this gallery yet.'}
				</p>
			{/if}
			{#each sections as s (s.id)}
				<section id={s.id} aria-label={s.name ?? 'Photos'}>
					{#if s.name}<h2>{s.name}</h2>{/if}
					<PhotoSection
						photos={s.photos}
						{design}
						{width}
						onopen={(p: ClientPhoto) => viewer?.open(p)}
						{onimageerror}
						{favourites}
						onfavourite={favourite}
					/>
				</section>
			{/each}
		</div>
	{:else if type === 'buttons' && (favourites || zips.length || sale || prints)}
		<div class="buttons">
			{#if zips.length === 1}
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- built with resolve() by the page -->
				<a class="action" href={zips[0].href} download>Download all</a>
			{:else if zips.length > 1}
				<button type="button" class="action" onclick={() => downloadDialog?.open()}>
					Download
				</button>
			{/if}
			{#if buying}
				<button type="button" class="action" onclick={() => basketDialog?.open()}>
					Basket ({buying.count})
				</button>
				{#if printing && (firstPrintable || buying.prints.length)}
					<button type="button" class="action" onclick={orderPrints}>Order prints</button>
				{/if}
				{#if sale && sale.albumPricePence !== null && !buying.wholeAlbum}
					<button type="button" class="action" onclick={wholeAlbum}>
						Whole album · {formatPrice(sale.albumPricePence)}
					</button>
				{/if}
			{:else if sale || prints}
				<p class="closed">
					{sale ? "Photos can't be bought right now." : "Prints can't be ordered right now."}
				</p>
			{/if}
			{#if favourites}
				<button
					type="button"
					class="action"
					aria-pressed={onlyFavourites}
					onclick={() => (onlyFavourites = !onlyFavourites)}
				>
					{onlyFavourites ? 'Show all photos' : `Favourites (${favourites.count})`}
				</button>
			{/if}
		</div>
	{/if}
{/snippet}

{#snippet studio()}
	{#if gallery.studio.logo}
		<p class="studio logo">
			<img
				src={gallery.studio.logo.url}
				width={gallery.studio.logo.width}
				height={gallery.studio.logo.height}
				alt={gallery.studio.name}
			/>
		</p>
	{:else}
		<p class="studio">{gallery.studio.name}</p>
	{/if}
{/snippet}

<div class="gallery" class:side style={vars} style:--g-justify={justify} bind:this={root}>
	{#if side}
		<aside>
			{@render studio()}
			{#each sideBlocks as type (type)}{@render block(type)}{/each}
		</aside>
		<main>
			{#each mainBlocks as type (type)}{@render block(type)}{/each}
		</main>
	{:else}
		{#if !studioOnCover}
			<header>{@render studio()}</header>
		{/if}
		<main>
			{#each mainBlocks as type (type)}{@render block(type)}{/each}
		</main>
	{/if}
	<footer>
		<p>Photography by {gallery.studio.name}</p>
		{#if reportHref}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- built with resolve() by the page -->
			<p><a class="report" href={reportHref}>Report this gallery</a></p>
		{/if}
	</footer>
</div>

<Viewer
	bind:this={viewer}
	style={vars}
	{photos}
	{onimageerror}
	{favourites}
	onfavourite={favourite}
	{downloadHref}
	basket={sale?.open ? buying : null}
	photoPricePence={sale?.photoPricePence ?? null}
	{purchases}
	onprint={printing ? orderPrint : null}
	{printNotice}
/>

{#if buying && galleryKey}
	<BasketDialog
		bind:this={basketDialog}
		style={vars}
		basket={buying}
		photos={allPhotos}
		albumPricePence={sale?.albumPricePence ?? null}
		{favourites}
		{galleryKey}
		online={(sale ?? prints)?.online ?? true}
		{purchases}
		printPrices={printing}
		sellsDownloads={!!sale?.open}
		onchangeprint={(line: PrintLine, photo: ClientPhoto) => printPanel?.open(photo, line)}
	/>
{/if}

{#if printing && buying}
	<PrintPanel
		bind:this={printPanel}
		style={vars}
		prices={printing}
		basket={buying}
		ondone={(message: string) => (printNotice = message)}
	/>
{/if}

{#if zips.length > 1}
	<DownloadDialog bind:this={downloadDialog} style={vars} options={zips} />
{/if}

{#if favourites}
	<NameDialog
		bind:this={nameDialog}
		studio={gallery.studio.name}
		style={vars}
		onsave={(name: string, photo: ClientPhoto) => favourites.start(name, photo.id)}
	/>
	<p class="status" role="status" style={vars}>{favourites.message}</p>
{/if}

<style>
	.gallery {
		min-height: 100vh;
		background: var(--g-bg);
		color: var(--g-fg);
		font-family: var(--g-body);
		font-size: 15px;
		line-height: 1.5;
		text-align: var(--g-align);
	}
	header {
		padding: 16px clamp(16px, 4vw, 40px);
		border-bottom: 1px solid var(--g-line);
	}
	.studio {
		margin: 0;
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.16em;
		text-transform: uppercase;
	}
	.logo {
		display: flex;
		justify-content: var(--g-justify, center);
		line-height: 0;
	}
	.logo img {
		width: auto;
		max-width: min(200px, 60vw);
		height: auto;
		max-height: 48px;
		object-fit: contain;
	}
	aside .logo img {
		max-height: 72px;
	}
	main {
		display: flex;
		flex-direction: column;
		gap: clamp(24px, 4vw, 40px);
		max-width: 1280px;
		margin: 0 auto;
		padding: clamp(24px, 5vw, 56px) clamp(12px, 3vw, 24px) 0;
	}
	.title h1 {
		margin: 0;
		font-family: var(--g-heading);
		font-size: clamp(24px, 9vw, var(--g-title));
		font-weight: 400;
		line-height: 1.1;
		overflow-wrap: anywhere;
	}
	.date {
		margin: 0 0 12px;
		color: var(--g-muted);
		font-size: 12px;
		letter-spacing: 0.16em;
		text-transform: uppercase;
	}
	.meta {
		margin: 8px 0 0;
		color: var(--g-muted);
	}
	.welcome {
		max-width: 640px;
		align-self: var(--g-justify);
		white-space: pre-line;
	}
	.welcome p {
		margin: 0 0 1em;
	}

	/* Cover */
	.cover {
		position: relative;
		height: min(var(--g-cover), 70svh);
		overflow: hidden;
		border-radius: var(--g-radius);
		background: var(--g-soft);
	}
	.cover img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	/* With the title on it, the cover spans the page edge to edge, as the first thing seen. */
	main:has(> .cover.full:first-child) {
		padding-top: 0;
	}
	.cover.full {
		width: 100vw;
		margin-left: calc(50% - 50vw);
		border-radius: 0;
	}
	.cover-text {
		position: absolute;
		inset: 0;
		display: flex;
		flex-direction: column;
		justify-content: space-between;
		padding: clamp(20px, 4vw, 40px);
		background: linear-gradient(to top, rgb(0 0 0 / 0.55), rgb(0 0 0 / 0) 60%);
		color: #fff;
	}
	.cover-text .studio {
		color: #fff;
	}
	.title.on-cover {
		margin-top: auto;
	}
	.title.on-cover .date {
		color: #fff;
		opacity: 0.9;
	}
	.view {
		display: inline-flex;
		align-items: center;
		height: 44px;
		margin-top: 20px;
		padding: 0 24px;
		border-radius: 22px;
		background: #fff;
		color: #111;
		font-weight: 600;
		text-decoration: none;
	}
	.view:focus-visible {
		outline: 3px solid #fff;
		outline-offset: 3px;
	}

	/* Buttons */
	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		justify-content: var(--g-justify);
	}
	.action {
		display: inline-flex;
		align-items: center;
		box-sizing: border-box;
		min-height: 44px;
		padding: 0 22px;
		border: 1px solid var(--g-line);
		border-radius: min(var(--g-radius), 22px);
		background: none;
		color: var(--g-fg);
		font: inherit;
		text-decoration: none;
		cursor: pointer;
	}
	.closed {
		margin: 0;
		align-self: center;
		color: var(--g-muted);
	}
	.action[aria-pressed='true'] {
		border-color: var(--g-fg);
	}
	.action:focus-visible {
		outline: 3px solid var(--g-fg);
		outline-offset: 2px;
	}
	.status:not(:empty) {
		position: fixed;
		bottom: 16px;
		left: 50%;
		z-index: 10;
		max-width: calc(100vw - 32px);
		margin: 0;
		padding: 12px 18px;
		border-radius: 10px;
		background: var(--g-fg);
		color: var(--g-bg);
		transform: translateX(-50%);
	}

	/* Menu */
	.menu ul {
		display: flex;
		flex-wrap: wrap;
		justify-content: var(--g-justify);
		gap: 4px 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.menu a {
		display: flex;
		gap: 12px;
		align-items: center;
		justify-content: space-between;
		min-height: 44px;
		padding: 0 14px;
		border-bottom: 1px solid transparent;
		color: var(--g-muted);
		text-decoration: none;
	}
	.menu a[aria-current='true'] {
		border-bottom-color: var(--g-fg);
		color: var(--g-fg);
	}
	.menu a:focus-visible {
		outline: 3px solid var(--g-fg);
		outline-offset: 2px;
	}
	.count {
		font-variant-numeric: tabular-nums;
	}

	/* Photos */
	.photos {
		display: flex;
		flex-direction: column;
		gap: clamp(32px, 5vw, 56px);
		text-align: start;
	}
	section {
		scroll-margin-top: 16px;
	}
	h2 {
		margin: 0 0 16px;
		font-family: var(--g-heading);
		font-size: clamp(20px, 4vw, 28px);
		font-weight: 400;
		text-align: var(--g-align);
	}
	.empty {
		color: var(--g-muted);
		text-align: var(--g-align);
	}
	footer {
		padding: 48px 24px;
		color: var(--g-muted);
		text-align: center;
	}
	footer p {
		margin: 0;
	}
	.report {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: inherit;
		font-size: 14px;
	}

	/* Side layout: a column for the title, menu and buttons beside the photos. */
	.side {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
	}
	.side aside {
		display: flex;
		flex: 1 1 260px;
		flex-direction: column;
		gap: 32px;
		box-sizing: border-box;
		padding: 32px clamp(16px, 3vw, 32px);
	}
	.side main {
		flex: 999 1 560px;
		min-width: 0;
		margin: 0;
		padding: 24px clamp(12px, 2vw, 24px) 0;
	}
	.side .menu ul {
		flex-direction: column;
		flex-wrap: nowrap;
	}
	.side .menu a {
		border: 0;
		border-radius: min(var(--g-radius), 8px);
	}
	.side .menu a[aria-current='true'] {
		background: var(--g-soft);
	}
	.side footer {
		flex-basis: 100%;
	}
	@media (min-width: 900px) {
		.side aside {
			position: sticky;
			top: 0;
			max-height: 100vh;
			overflow-y: auto;
			border-right: 1px solid var(--g-line);
		}
	}
	@media (max-width: 899px) {
		.side aside {
			border-bottom: 1px solid var(--g-line);
		}
	}
</style>

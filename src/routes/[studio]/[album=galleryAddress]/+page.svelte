<script lang="ts">
	import { GalleryPhotos, type ClientPhoto } from '#lib/gallery/photos.svelte.ts';
	import type { PageProps } from './$types';

	// A plain client gallery. Step 11 replaces how it looks with the album's design.

	let { data }: PageProps = $props();

	// The page's data only changes on navigation, which remounts this component.
	// svelte-ignore state_referenced_locally
	const gallery = data.gallery;
	// svelte-ignore state_referenced_locally
	const store = data.photos && gallery ? new GalleryPhotos(gallery.key, data.photos) : null;

	$effect(() => store?.start());

	const sections = $derived.by(() => {
		if (!gallery || !store) return [];
		const loose = store.photos.filter((p) => !p.folderId);
		return [
			...(loose.length ? [{ id: 'loose', name: null as string | null, photos: loose }] : []),
			...gallery.folders.map((f) => ({
				id: f.id,
				name: f.name,
				photos: store.photos.filter((p) => p.folderId === f.id)
			}))
		].filter((s) => s.photos.length > 0);
	});

	let openIndex = $state<number | null>(null);
	let dialog = $state<HTMLDialogElement>();
	const current = $derived<ClientPhoto | null>(
		openIndex === null || !store ? null : (store.photos[openIndex] ?? null)
	);

	function show(photo: ClientPhoto) {
		openIndex = store!.photos.indexOf(photo);
		dialog?.showModal();
	}
	function step(by: number) {
		if (openIndex === null || !store) return;
		const count = store.photos.length;
		openIndex = (openIndex + by + count) % count;
	}
	function onKey(event: KeyboardEvent) {
		if (event.key === 'ArrowRight') step(1);
		if (event.key === 'ArrowLeft') step(-1);
	}

	const date = (iso: string | null) =>
		iso
			? new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
					day: 'numeric',
					month: 'long',
					year: 'numeric',
					timeZone: 'UTC'
				})
			: null;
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
	<main>
		<header>
			<p class="studio">{gallery.studio.name}</p>
			<h1>{gallery.title}</h1>
			{#if gallery.shootDate}<p class="date">{date(gallery.shootDate)}</p>{/if}
		</header>

		{#if gallery.cover}
			<img
				class="cover"
				src={gallery.cover.previewUrl}
				alt=""
				style:object-position="{gallery.cover.focalX}% {gallery.cover.focalY}%"
			/>
		{/if}

		{#if store.photos.length === 0}
			<p>There are no photos in this gallery yet.</p>
		{/if}

		{#each sections as section (section.id)}
			<section aria-label={section.name ?? 'Photos'}>
				{#if section.name}<h2>{section.name}</h2>{/if}
				<ul>
					{#each section.photos as photo (photo.id)}
						<li>
							<button type="button" onclick={() => show(photo)} aria-label="Open {photo.filename}">
								<img
									src={photo.thumbUrl}
									alt=""
									width={photo.width}
									height={photo.height}
									loading="lazy"
									onerror={() => store.imageFailed()}
								/>
							</button>
						</li>
					{/each}
				</ul>
			</section>
		{/each}
	</main>

	<dialog
		bind:this={dialog}
		class="viewer"
		aria-label={current?.filename ?? 'Photo'}
		closedby="any"
		onclose={() => (openIndex = null)}
		onkeydown={onKey}
	>
		{#if current}
			<img src={current.previewUrl} alt={current.filename} onerror={() => store.imageFailed()} />
			<div class="controls">
				<button type="button" onclick={() => step(-1)}>Previous</button>
				<span>{(openIndex ?? 0) + 1} of {store.photos.length}</span>
				<button type="button" onclick={() => step(1)}>Next</button>
				<button type="button" onclick={() => dialog?.close()}>Close</button>
			</div>
		{/if}
	</dialog>
{/if}

<style>
	:global(body) {
		margin: 0;
		font-family: system-ui, sans-serif;
		background: #fff;
		color: #161616;
	}
	main {
		max-width: 1200px;
		margin: 0 auto;
		padding: 32px 16px 64px;
	}
	header {
		margin-bottom: 24px;
		text-align: center;
	}
	.studio,
	.date {
		margin: 0;
		color: #5c5c5c;
	}
	h1 {
		margin: 8px 0;
		font-size: 2rem;
		font-weight: 500;
	}
	h2 {
		margin: 40px 0 12px;
		font-size: 1.25rem;
		font-weight: 500;
	}
	.cover {
		display: block;
		width: 100%;
		height: min(60vh, 560px);
		object-fit: cover;
		margin-bottom: 24px;
	}
	ul {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
		gap: 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li button {
		display: block;
		width: 100%;
		padding: 0;
		border: 0;
		background: #eee;
		cursor: zoom-in;
	}
	li button:focus-visible {
		outline: 3px solid #161616;
		outline-offset: 2px;
	}
	li img {
		display: block;
		width: 100%;
		height: auto;
		aspect-ratio: 1;
		object-fit: cover;
	}
	.viewer {
		width: 100vw;
		max-width: none;
		height: 100dvh;
		max-height: none;
		margin: 0;
		padding: 0;
		border: 0;
		background: #0d0d0d;
		color: #fff;
	}
	.viewer::backdrop {
		background: #0d0d0d;
	}
	.viewer img {
		display: block;
		width: 100%;
		height: calc(100dvh - 64px);
		object-fit: contain;
	}
	.controls {
		display: flex;
		gap: 16px;
		align-items: center;
		justify-content: center;
		height: 64px;
	}
	.controls button {
		padding: 8px 16px;
		border: 1px solid #fff6;
		border-radius: 999px;
		background: transparent;
		color: #fff;
		font: inherit;
		cursor: pointer;
	}
	.locked {
		max-width: 480px;
		text-align: center;
	}
</style>

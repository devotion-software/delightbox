<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import GalleryView from '#lib/components/gallery/GalleryView.svelte';
	import { galleryDesignSchema } from '#lib/design/schema.ts';
	import { Favourites } from '#lib/gallery/favourites.svelte.ts';
	import type { PageProps } from './$types';

	// The gallery as clients will see it, inside the editor's frame. The editor sends each
	// change as a message; only messages from the page that framed us (same site) are used,
	// and a design is checked against the schema before it is drawn.

	let { data }: PageProps = $props();

	// svelte-ignore state_referenced_locally
	let design = $state(data.design);
	// svelte-ignore state_referenced_locally
	let focal = $state(
		data.gallery.cover ? { x: data.gallery.cover.focalX, y: data.gallery.cover.focalY } : null
	);
	const gallery = $derived({
		...data.gallery,
		cover:
			data.gallery.cover && focal
				? { ...data.gallery.cover, focalX: focal.x, focalY: focal.y }
				: data.gallery.cover
	});

	// Hearts work here but save nothing (no gallery key): the photographer sees how they look.
	const favourites = $derived(
		data.gallery.favouritesEnabled
			? new Favourites(null, { name: null, photoIds: [], needsName: false })
			: null
	);

	type Message =
		| { type: 'design'; design: unknown }
		| { type: 'focal'; x: number; y: number }
		| { type: 'reload' }
		| { type: 'scrollTo'; id: string };

	function onmessage(event: MessageEvent) {
		if (event.origin !== location.origin || event.source !== parent) return;
		const m = event.data as Message;
		if (m.type === 'design') {
			const parsed = galleryDesignSchema.safeParse(m.design);
			if (parsed.success) design = parsed.data;
		} else if (m.type === 'focal') {
			focal = { x: Math.round(m.x), y: Math.round(m.y) };
		} else if (m.type === 'reload') {
			void invalidateAll().then(() => {
				design = data.design;
				focal = data.gallery.cover
					? { x: data.gallery.cover.focalX, y: data.gallery.cover.focalY }
					: null;
			});
		} else if (m.type === 'scrollTo') {
			document.getElementById(m.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
		}
	}
	$effect(() => {
		parent.postMessage({ type: 'ready' }, location.origin);
	});
</script>

<svelte:window {onmessage} />
<svelte:head>
	<title>Preview · {data.gallery.title}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<GalleryView {design} {gallery} photos={data.photos} initialWidth={1232} {favourites} />

<style>
	:global(body) {
		margin: 0;
	}
</style>

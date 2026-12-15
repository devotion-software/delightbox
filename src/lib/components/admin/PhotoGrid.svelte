<script lang="ts">
	import { enhance } from '$app/forms';
	import { plural } from '#lib/format.ts';
	import Button from './Button.svelte';
	import Dialog from './Dialog.svelte';

	type Photo = {
		id: string;
		folderId: string | null;
		filename: string;
		width: number;
		height: number;
		thumbUrl: string;
	};
	type Props = {
		photos: Photo[];
		folders: { id: string; name: string }[];
		coverPhotoId: string | null;
	};
	let { photos, folders, coverPhotoId }: Props = $props();

	let selected = $state<string[]>([]);
	let confirmOpen = $state(false);

	// Photos that were deleted elsewhere drop out of the selection.
	$effect(() => {
		const ids = new Set(photos.map((p) => p.id));
		if (selected.some((id) => !ids.has(id))) selected = selected.filter((id) => ids.has(id));
	});

	const sections = $derived(
		[
			{
				id: null,
				name: folders.length ? 'No folder' : null,
				photos: photos.filter((p) => !p.folderId)
			},
			...folders.map((f) => ({
				id: f.id,
				name: f.name,
				photos: photos.filter((p) => p.folderId === f.id)
			}))
		].filter((s) => s.photos.length > 0)
	);

	const done =
		() =>
		async ({ update }: { update: () => Promise<void> }) => {
			confirmOpen = false;
			await update();
			selected = [];
		};
</script>

{#if photos.length}
	<div class="toolbar" aria-live="polite">
		{#if selected.length}
			<span>{plural(selected.length, 'photo')} selected</span>
			{#if selected.length === 1 && selected[0] !== coverPhotoId}
				<form method="POST" action="?/setCover" use:enhance={done}>
					<input type="hidden" name="photoId" value={selected[0]} />
					<Button type="submit">Use as cover</Button>
				</form>
			{/if}
			<Button onclick={() => (confirmOpen = true)}><span class="danger">Delete</span></Button>
			<Button variant="quiet" onclick={() => (selected = [])}>Clear selection</Button>
		{:else}
			<span class="muted">
				{plural(photos.length, 'photo')}. Select photos to delete them or pick the cover.
			</span>
		{/if}
	</div>

	{#each sections as section (section.id)}
		<div class="group">
			{#if section.name}<h3>{section.name}</h3>{/if}
			<ul class="grid" aria-label={section.name ? `${section.name} photos` : 'Album photos'}>
				{#each section.photos as photo (photo.id)}
					<li class:chosen={selected.includes(photo.id)}>
						<label>
							<img
								src={photo.thumbUrl}
								alt=""
								width={photo.width}
								height={photo.height}
								loading="lazy"
								decoding="async"
							/>
							<span class="pick">
								<input type="checkbox" value={photo.id} bind:group={selected} />
								<span class="filename">{photo.filename}</span>
							</span>
						</label>
						{#if photo.id === coverPhotoId}<span class="cover">Cover</span>{/if}
					</li>
				{/each}
			</ul>
		</div>
	{/each}
{/if}

<Dialog bind:open={confirmOpen} title="Delete {plural(selected.length, 'photo')}?">
	{#snippet children(close)}
		<p>They are removed from the album and from storage for good. This cannot be undone.</p>
		<form method="POST" action="?/deletePhotos" class="dialog-actions" use:enhance={done}>
			{#each selected as id (id)}<input type="hidden" name="photoId" value={id} />{/each}
			<Button onclick={close}>Cancel</Button>
			<Button type="submit" variant="primary">Delete for good</Button>
		</form>
	{/snippet}
</Dialog>

<style>
	.toolbar {
		position: sticky;
		top: 0;
		z-index: 1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		min-height: 48px;
		padding: 4px 0;
		background: var(--bg);
	}
	.group {
		display: grid;
		gap: 8px;
	}
	h3 {
		margin: 8px 0 0;
		font-size: 15px;
		font-weight: 600;
	}
	.grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
		gap: 12px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		position: relative;
	}
	label {
		display: grid;
		gap: 6px;
		cursor: pointer;
	}
	img {
		display: block;
		width: 100%;
		height: auto;
		aspect-ratio: 1;
		object-fit: cover;
		border-radius: 8px;
		background: var(--soft);
		outline: 3px solid transparent;
		outline-offset: 2px;
	}
	.chosen img {
		outline-color: var(--fg);
	}
	.pick {
		display: flex;
		align-items: center;
		gap: 6px;
		min-width: 0;
		font-size: 13px;
	}
	.pick input {
		flex: none;
		width: 18px;
		height: 18px;
		margin: 0;
		accent-color: var(--fg);
	}
	.filename {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.cover {
		position: absolute;
		top: 8px;
		left: 8px;
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--bg);
		color: var(--fg);
		font-size: 12px;
		font-weight: 600;
	}
	.danger {
		color: var(--danger);
	}
	.dialog-actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
</style>

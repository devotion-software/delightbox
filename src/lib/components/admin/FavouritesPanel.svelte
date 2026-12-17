<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { plural } from '#lib/format.ts';
	import Button from './Button.svelte';
	import Dialog from './Dialog.svelte';

	// Clients' favourites on the album page (step 16): one list per client, with thumbnails,
	// the file names to copy (they paste into Lightroom's filter) and a CSV download.

	type List = {
		id: string;
		who: string;
		email: string | null;
		updatedAt: string;
		photos: { id: string; filename: string; folder: string | null }[];
	};
	type Props = {
		albumId: string;
		enabled: boolean;
		lists: List[];
		/** Thumbnail links by photo ID (the album page already has them). */
		thumbs: Map<string, string | null>;
	};
	let { albumId, enabled, lists, thumbs }: Props = $props();

	const SHOWN = 12;
	let status = $state('');
	let removing = $state<List | null>(null);
	let removeOpen = $state(false);
	let busy = $state(false);
	let error = $state('');

	const when = (iso: string) =>
		new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

	async function copy(list: List) {
		await navigator.clipboard.writeText(list.photos.map((p) => p.filename).join(', '));
		status = `Copied ${plural(list.photos.length, 'file name')} from ${list.who}'s favourites.`;
	}

	async function remove() {
		if (!removing) return;
		busy = true;
		error = '';
		const res = await fetch(`/api/v1/albums/${albumId}/favourites/${removing.id}`, {
			method: 'DELETE'
		}).catch(() => null);
		busy = false;
		if (!res?.ok) {
			error = 'The list was not removed. Please try again.';
			return;
		}
		status = `Removed ${removing.who}'s favourites.`;
		removeOpen = false;
		await invalidateAll();
	}
</script>

<section aria-labelledby="favourites-heading">
	<h2 id="favourites-heading">Favourites</h2>
	{#if !enabled}
		<p class="muted">
			Favourites are off for this album. Turn them on in the design's last step, Client actions.
		</p>
	{:else if lists.length === 0}
		<p class="muted">
			No favourites yet. Clients tap the heart on a photo; each client's picks show here.
		</p>
	{:else}
		<p class="muted">
			Copy the file names and paste them into Lightroom's filter (Text, Filename, Contains) to find
			the photos.
		</p>
	{/if}
	<p class="visually-hidden" role="status">{status}</p>

	{#if lists.length}
		<ul class="lists">
			{#each lists as list (list.id)}
				<li>
					<div class="head">
						<div>
							<strong>{list.who}</strong>
							<span class="muted">
								{plural(list.photos.length, 'photo')} · changed {when(list.updatedAt)}
							</span>
						</div>
						<div class="actions">
							<Button onclick={() => copy(list)}>
								Copy file names<span class="visually-hidden"> from {list.who}'s favourites</span>
							</Button>
							<a
								class="download"
								href={resolve('/api/v1/albums/[id]/favourites/[listId]/export', {
									id: albumId,
									listId: list.id
								})}
								download
							>
								Download CSV<span class="visually-hidden"> of {list.who}'s favourites</span>
							</a>
							<Button
								variant="quiet"
								onclick={() => {
									removing = list;
									error = '';
									removeOpen = true;
								}}
							>
								<span class="danger">Remove</span><span class="visually-hidden">
									{list.who}'s favourites
								</span>
							</Button>
						</div>
					</div>
					<ul class="thumbs" aria-label="{list.who}'s favourites">
						{#each list.photos.slice(0, SHOWN) as photo (photo.id)}
							<li>
								{#if thumbs.get(photo.id)}
									<img src={thumbs.get(photo.id)} alt={photo.filename} loading="lazy" />
								{:else}
									<span>{photo.filename}</span>
								{/if}
							</li>
						{/each}
						{#if list.photos.length > SHOWN}
							<li class="more">+{list.photos.length - SHOWN}</li>
						{/if}
					</ul>
				</li>
			{/each}
		</ul>
	{/if}
</section>

<Dialog bind:open={removeOpen} title="Remove {removing?.who ?? ''}'s favourites?">
	{#snippet children(close)}
		<p>
			The list goes from this page. If the client picks again, a new list starts. Their photos stay
			in the album.
		</p>
		{#if error}<p class="danger" role="alert">{error}</p>{/if}
		<div class="dialog-actions">
			<Button onclick={close}>Cancel</Button>
			<Button variant="primary" {busy} onclick={remove}>Remove list</Button>
		</div>
	{/snippet}
</Dialog>

<style>
	.lists {
		display: grid;
		gap: 16px;
		margin: 16px 0 0;
		padding: 0;
		list-style: none;
	}
	.lists > li {
		padding: 16px;
		border: 1px solid var(--line);
		border-radius: 12px;
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		align-items: center;
		justify-content: space-between;
	}
	.head strong {
		display: block;
		overflow-wrap: anywhere;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
	}
	.download {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		padding: 0 16px;
		border: 1px solid var(--line);
		border-radius: 999px;
		color: inherit;
		font-weight: 600;
		text-decoration: none;
	}
	.download:focus-visible {
		outline: 3px solid var(--focus, currentColor);
		outline-offset: 2px;
	}
	.thumbs {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(64px, 1fr));
		gap: 6px;
		margin: 12px 0 0;
		padding: 0;
		list-style: none;
	}
	.thumbs li {
		aspect-ratio: 1;
		overflow: hidden;
		border-radius: 6px;
		background: var(--soft, rgb(0 0 0 / 0.06));
	}
	.thumbs img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.thumbs span {
		display: block;
		padding: 4px;
		font-size: 11px;
		overflow-wrap: anywhere;
	}
	.more {
		display: flex;
		align-items: center;
		justify-content: center;
		font-weight: 600;
	}
	.dialog-actions {
		display: flex;
		gap: 8px;
		justify-content: flex-end;
	}
	.muted {
		color: var(--muted);
	}
	.danger {
		color: var(--danger);
	}
</style>

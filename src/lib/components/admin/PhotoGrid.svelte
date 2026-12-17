<script lang="ts">
	import { enhance } from '$app/forms';
	import { untrack } from 'svelte';
	import {
		dndzone,
		SOURCES,
		TRIGGERS,
		type DndEvent,
		type TransformDraggedElementFunction
	} from 'svelte-dnd-action';
	import {
		applyPlace,
		buildLayout,
		changesNothing,
		inOrder,
		placementFromDrop,
		type Group,
		type Placement
	} from '#lib/arrange/layout.ts';
	import type { Saver } from '#lib/arrange/saver.svelte.ts';
	import { plural } from '#lib/format.ts';
	import FileTile from '../FileTile.svelte';
	import Button from './Button.svelte';
	import Dialog from './Dialog.svelte';

	type Photo = {
		id: string;
		folderId: string | null;
		filename: string;
		width: number;
		height: number;
		/** Null: a file without a preview, shown as a tile. */
		thumbUrl: string | null;
	};
	type Props = {
		albumId: string;
		photos: Photo[];
		folders: { id: string; name: string }[];
		coverPhotoId: string | null;
		saver: Saver;
	};
	let { albumId, photos, folders, coverPhotoId, saver }: Props = $props();

	let selected = $state<string[]>([]);
	let confirmOpen = $state(false);

	// The layout shown. It follows the page's data, except while a drag or save is under way;
	// the saver reloads the data once everything is saved.
	let layout = $state<Group<Photo>[]>([]);
	let dragging = $state(false);
	$effect(() => {
		const fresh = buildLayout(
			photos,
			folders.map((f) => f.id)
		);
		untrack(() => {
			if (!dragging && !saver.busy) layout = fresh;
		});
	});

	// Photos that were deleted elsewhere drop out of the selection.
	$effect(() => {
		const ids = new Set(photos.map((p) => p.id));
		if (selected.some((id) => !ids.has(id))) selected = selected.filter((id) => ids.has(id));
	});

	const nameOf = (folderId: string | null) =>
		folderId ? (folders.find((f) => f.id === folderId)?.name ?? 'Folder') : 'Not in a folder';
	const zoneLabel = (g: Group<Photo>) =>
		!folders.length
			? 'Album photos'
			: g.folderId
				? `${nameOf(g.folderId)} photos`
				: 'Photos not in a folder';
	// Without folders there is only one section; empty folders still show, as drop targets.
	const shown = $derived(
		layout.filter((g) => g.folderId !== null || g.photos.length || folders.length)
	);

	function place(placement: Placement, from: Group<Photo>[]) {
		layout = applyPlace(from, placement);
		if (changesNothing(from, placement)) return;
		saver.save({ path: `/api/v1/albums/${albumId}/photos/place`, method: 'POST', body: placement });
	}

	// Dragging. With a pointer, a selected photo carries the rest of the selection with it.
	let before: Group<Photo>[] = [];
	let carrying = $state<string[]>([]);

	const groupIndex = (folderId: string | null) => layout.findIndex((g) => g.folderId === folderId);

	function consider(folderId: string | null, e: CustomEvent<DndEvent<Photo>>) {
		const { items, info } = e.detail;
		const i = groupIndex(folderId);
		if (info.trigger === TRIGGERS.DRAG_STARTED) {
			dragging = true;
			before = $state.snapshot<Group<Photo>[]>(layout);
			carrying =
				info.source === SOURCES.POINTER && selected.includes(info.id) && selected.length > 1
					? inOrder(before)
							.map((p) => p.id)
							.filter((id) => selected.includes(id))
					: [info.id];
			// The other carried photos stay where they are (dimmed) until the drop, so nothing
			// shifts under the pointer.
		}
		if (info.trigger === TRIGGERS.DRAG_STOPPED) dragging = false;
		layout[i].photos = items;
	}

	function finalize(folderId: string | null, e: CustomEvent<DndEvent<Photo>>) {
		const { items, info } = e.detail;
		if (info.source === SOURCES.KEYBOARD) {
			// Each key press is a finished move. Work it out from the layout before this event:
			// the zone it left may or may not have been updated yet, which applyPlace allows for.
			const base = $state.snapshot<Group<Photo>[]>(layout);
			if (info.trigger === TRIGGERS.DROPPED_INTO_ZONE) {
				place(placementFromDrop(items, info.id, folderId, [info.id]), base);
			} else {
				layout[groupIndex(folderId)].photos = items;
			}
			return;
		}
		dragging = false;
		const carried = carrying;
		carrying = [];
		if (info.trigger === TRIGGERS.DROPPED_INTO_ZONE) {
			place(placementFromDrop(items, info.id, folderId, carried), before);
		} else if (info.trigger === TRIGGERS.DROPPED_OUTSIDE_OF_ANY) {
			layout = before;
		}
		// DROPPED_INTO_ANOTHER: the zone it landed in does the work.
	}

	/** The dragged copy shows how many photos it carries. */
	const badge: TransformDraggedElementFunction = (element) => {
		if (element && carrying.length > 1) element.dataset.count = plural(carrying.length, 'photo');
	};

	// "Move to…": the keyboard-friendly way to move a selection.
	let destination = $state('');
	// Without folders there is one place to move to: the album itself.
	const destinations = $derived(
		layout.flatMap((g) => {
			const key = g.folderId ?? '';
			const [start, end] = !folders.length
				? ['Start of the album', 'End of the album']
				: g.folderId
					? [`Start of ${nameOf(g.folderId)}`, `End of ${nameOf(g.folderId)}`]
					: ['Start, not in a folder', 'End, not in a folder'];
			return [
				{ value: `start:${key}`, label: start },
				{ value: `end:${key}`, label: end }
			];
		})
	);
	function moveSelection() {
		const [where, key] = [
			destination.split(':')[0],
			destination.slice(destination.indexOf(':') + 1)
		];
		if (!where) return;
		const folderId = key || null;
		const ids = inOrder(layout)
			.map((p) => p.id)
			.filter((id) => selected.includes(id));
		const group = layout[groupIndex(folderId)];
		const first = group.photos.find((p) => !selected.includes(p.id));
		place(
			{ photoIds: ids, folderId, beforePhotoId: where === 'start' ? (first?.id ?? null) : null },
			$state.snapshot<Group<Photo>[]>(layout)
		);
		destination = '';
	}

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
			{#if selected.length === 1 && selected[0] !== coverPhotoId && photos.find((p) => p.id === selected[0])?.thumbUrl}
				<form method="POST" action="?/setCover" use:enhance={done}>
					<input type="hidden" name="photoId" value={selected[0]} />
					<Button type="submit">Use as cover</Button>
				</form>
			{/if}
			<span class="move">
				<label for="move-to" class="visually-hidden">Move selected photos to</label>
				<select id="move-to" bind:value={destination}>
					<option value="">Move to…</option>
					{#each destinations as d (d.value)}<option value={d.value}>{d.label}</option>{/each}
				</select>
				<Button onclick={moveSelection} disabled={!destination}>Move</Button>
			</span>
			<Button onclick={() => (confirmOpen = true)}><span class="danger">Delete</span></Button>
			<Button variant="quiet" onclick={() => (selected = [])}>Clear selection</Button>
		{:else}
			<span class="muted">
				{plural(photos.length, 'photo')}. Drag to arrange, or select photos to move, delete or pick
				the cover.
			</span>
		{/if}
	</div>

	{#each shown as group (group.folderId ?? 'none')}
		<div class="group">
			{#if folders.length}<h3>{nameOf(group.folderId)}</h3>{/if}
			<ul
				class="grid"
				class:empty={group.photos.length === 0}
				aria-label={zoneLabel(group)}
				use:dndzone={{
					items: group.photos,
					flipDurationMs: 0,
					delayTouchStart: 200,
					dropTargetStyle: { outline: '2px dashed currentColor', outlineOffset: '4px' },
					transformDraggedElement: badge
				}}
				onconsider={(e: CustomEvent<DndEvent<Photo>>) => consider(group.folderId, e)}
				onfinalize={(e: CustomEvent<DndEvent<Photo>>) => finalize(group.folderId, e)}
			>
				{#each group.photos as photo (photo.id)}
					<li
						class:chosen={selected.includes(photo.id)}
						class:carried={carrying.length > 1 && carrying.includes(photo.id)}
						aria-label={photo.filename}
					>
						<label>
							{#if photo.thumbUrl}
								<img
									src={photo.thumbUrl}
									alt=""
									width={photo.width}
									height={photo.height}
									loading="lazy"
									decoding="async"
									draggable="false"
								/>
							{:else}
								<FileTile filename={photo.filename} showName={false} class="tile" />
							{/if}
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
	.move {
		display: inline-flex;
		gap: 8px;
		align-items: center;
	}
	select {
		height: 40px;
		padding: 0 12px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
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
		min-height: 64px;
		margin: 0;
		padding: 0;
		list-style: none;
		border-radius: 8px;
	}
	.grid.empty {
		place-items: center;
		border: 1px dashed var(--line);
	}
	.grid.empty::after {
		content: 'Drag photos here';
		grid-column: 1 / -1;
		color: var(--muted);
		font-size: 13px;
	}
	li {
		position: relative;
		border-radius: 8px;
	}
	li:focus-visible {
		outline: 3px solid var(--fg);
		outline-offset: 2px;
	}
	label {
		display: grid;
		gap: 6px;
		cursor: grab;
	}
	label :global(.tile) {
		aspect-ratio: 1;
		border-radius: 8px;
		color: var(--fg);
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
		-webkit-user-drag: none;
		user-select: none;
	}
	.chosen img {
		outline-color: var(--fg);
	}
	.carried {
		opacity: 0.35;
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
		width: 24px;
		height: 24px;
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
	:global(#dnd-action-dragged-el[data-count])::after {
		content: attr(data-count);
		position: absolute;
		top: 8px;
		right: 8px;
		padding: 2px 8px;
		border-radius: 999px;
		background: var(--fg);
		color: var(--bg);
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

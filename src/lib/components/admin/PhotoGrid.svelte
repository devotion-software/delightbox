<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import { apiCall, HttpError, put } from '#lib/upload/http.ts';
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
		mimeType: string;
		hasPreview: boolean;
		/** Per-file selling (18 Dec 2026). */
		downloadable: boolean;
		printable: boolean;
		needsPrintJpeg: boolean;
		printJpeg: { width: number; height: number; bytes: number } | null;
	};
	type Props = {
		albumId: string;
		photos: Photo[];
		folders: { id: string; name: string }[];
		coverPhotoId: string | null;
		saver: Saver;
		/** Whether the album lets clients download (free or paid) and order prints. */
		downloadsOn: boolean;
		printsOn: boolean;
	};
	let { albumId, photos, folders, coverPhotoId, saver, downloadsOn, printsOn }: Props = $props();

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

	// Per-file selling (18 Dec 2026): what clients can do with the selected files.
	let selling = $state('');
	let notice = $state('');
	let busy = $state(false);
	const SELLING = {
		download: { downloadable: true },
		'view-only': { downloadable: false },
		prints: { printable: true },
		'no-prints': { printable: false }
	} as const;
	async function applySelling() {
		const choice = SELLING[selling as keyof typeof SELLING];
		if (!choice || busy) return;
		busy = true;
		notice = '';
		try {
			await apiCall('POST', `/api/v1/albums/${albumId}/photos/selling`, {
				photoIds: selected,
				...choice
			});
			await invalidateAll();
			notice = `${plural(selected.length, 'photo')} changed.`;
			selling = '';
		} catch (error) {
			notice = error instanceof HttpError ? error.message : 'That did not save. Try again.';
		} finally {
			busy = false;
		}
	}

	// A print JPEG: the high-resolution JPEG prints are made from, for files that are not
	// JPEGs. It must be the photo's shape and counts towards storage.
	const one = $derived(selected.length === 1 ? photos.find((p) => p.id === selected[0]) : null);
	let printInput = $state<HTMLInputElement>();
	let sent = $state<number | null>(null);
	async function sendPrintJpeg(file: File) {
		if (!one || busy) return;
		const photo = one;
		const base = `/api/v1/albums/${albumId}/photos/${photo.id}/print-jpeg`;
		busy = true;
		notice = '';
		sent = 0;
		const stop = new AbortController();
		try {
			const { upload } = await apiCall<{ upload: { url: string; contentType: string } }>(
				'POST',
				base,
				{ bytes: file.size }
			);
			try {
				await put(upload.url, file, {
					contentType: upload.contentType,
					signal: stop.signal,
					onProgress: (n) => (sent = Math.round((n / file.size) * 100))
				});
				await apiCall('POST', `${base}/complete`);
			} catch (error) {
				await apiCall('POST', `${base}/cancel`).catch(() => {});
				throw error;
			}
			await invalidateAll();
			notice = `Print JPEG added to ${photo.filename}.`;
		} catch (error) {
			notice =
				error instanceof HttpError && error.body.message
					? error.body.message
					: 'The print JPEG did not upload. Try again.';
		} finally {
			busy = false;
			sent = null;
			if (printInput) printInput.value = '';
		}
	}
	async function removePrintJpeg() {
		if (!one || busy) return;
		busy = true;
		notice = '';
		try {
			await apiCall('DELETE', `/api/v1/albums/${albumId}/photos/${one.id}/print-jpeg`);
			await invalidateAll();
			notice = 'Print JPEG removed.';
		} catch {
			notice = 'That did not save. Try again.';
		} finally {
			busy = false;
		}
	}
	const pixels = (j: { width: number; height: number }) => `${j.width} × ${j.height} pixels`;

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
			{#if downloadsOn || printsOn}
				<span class="move">
					<label for="selling" class="visually-hidden">What clients can do with them</label>
					<select id="selling" bind:value={selling} disabled={busy}>
						<option value="">Clients can…</option>
						{#if downloadsOn}
							<option value="download">Download or buy</option>
							<option value="view-only">View only</option>
						{/if}
						{#if printsOn}
							<option value="prints">Order prints</option>
							<option value="no-prints">No prints</option>
						{/if}
					</select>
					<Button onclick={applySelling} disabled={!selling || busy}>Apply</Button>
				</span>
			{/if}
			{#if printsOn && one && one.printable && one.hasPreview}
				<input
					bind:this={printInput}
					type="file"
					accept="image/jpeg"
					class="visually-hidden"
					tabindex="-1"
					aria-hidden="true"
					onchange={(e) => {
						const file = e.currentTarget.files?.[0];
						if (file) void sendPrintJpeg(file);
					}}
				/>
				<Button onclick={() => printInput?.click()} disabled={busy}>
					{one.printJpeg ? 'Replace print JPEG' : 'Add print JPEG'}
				</Button>
				{#if one.printJpeg}
					<Button variant="quiet" onclick={removePrintJpeg} disabled={busy}>
						Remove print JPEG
					</Button>
				{/if}
			{/if}
			<Button onclick={() => (confirmOpen = true)}><span class="danger">Delete</span></Button>
			<Button variant="quiet" onclick={() => (selected = [])}>Clear selection</Button>
		{:else}
			<span class="muted">
				{plural(photos.length, 'photo')}. Drag to arrange, or select photos to move, delete, pick
				the cover{downloadsOn || printsOn ? ' or choose what clients can do with them' : ''}.
			</span>
		{/if}
	</div>
	{#if sent !== null}
		<p class="muted" role="status">Uploading print JPEG… {sent}%</p>
	{:else if notice}
		<p class="muted" role="status">{notice}</p>
	{/if}
	{#if one && printsOn && one.printable && one.hasPreview}
		<p class="muted">
			{#if one.printJpeg}
				Prints of {one.filename} are made from its print JPEG ({pixels(one.printJpeg)}).
			{:else if one.mimeType === 'image/jpeg'}
				Prints of {one.filename} are made from it. To print from another version (an edit for print, say),
				add a print JPEG.
			{:else if one.needsPrintJpeg}
				Prints of {one.filename} need a print JPEG: a high-resolution JPEG of the same picture, the same
				shape. It counts towards your storage.
			{/if}
		</p>
	{/if}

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
						{#if (downloadsOn && !photo.downloadable) || (printsOn && (!photo.printable || photo.needsPrintJpeg))}
							<span class="labels">
								{#if downloadsOn && !photo.downloadable}<span>View only</span>{/if}
								{#if printsOn && !photo.printable}<span>No prints</span>
								{:else if printsOn && photo.needsPrintJpeg}<span>Needs print JPEG</span>{/if}
							</span>
						{/if}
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
	.labels {
		position: absolute;
		top: 8px;
		right: 8px;
		display: grid;
		justify-items: end;
		gap: 4px;
		pointer-events: none;
	}
	.labels span {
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

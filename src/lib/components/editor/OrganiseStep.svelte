<script lang="ts">
	import { resolve } from '$app/paths';
	import { untrack } from 'svelte';
	import { dragHandle, dragHandleZone, SOURCES, TRIGGERS, type DndEvent } from 'svelte-dnd-action';
	import { request } from '#lib/editor/request.ts';
	import { plural } from '#lib/format.ts';
	import Button from '../admin/Button.svelte';
	import Dialog from '../admin/Dialog.svelte';

	// Step 1: the album's folders. Add, rename, delete and drag to reorder; choosing one shows
	// it in the preview. Photos are moved between folders on the album page.

	type Folder = { id: string; name: string; photoCount: number };
	type Props = {
		albumId: string;
		folders: Folder[];
		looseCount: number;
		changed: () => Promise<void>;
		show: (sectionId: string) => void;
	};
	let { albumId, folders: given, looseCount, changed, show }: Props = $props();

	let folders = $state<Folder[]>([]);
	let dragging = false;
	$effect(() => {
		const fresh = given;
		untrack(() => {
			if (!dragging) folders = fresh;
		});
	});

	let message = $state('');
	let error = $state('');
	async function run(work: () => Promise<unknown>, done: string) {
		error = '';
		try {
			await work();
			message = done;
		} catch (e) {
			error = e instanceof Error ? e.message : 'That did not work.';
		}
		await changed();
	}

	let newName = $state('');
	const add = () =>
		run(async () => {
			await request('POST', `/albums/${albumId}/folders`, { name: newName });
			newName = '';
		}, 'Folder added.');

	let renaming = $state<string | null>(null);
	let renameTo = $state('');
	const rename = (id: string) =>
		run(async () => {
			await request('PATCH', `/albums/${albumId}/folders/${id}`, { name: renameTo });
			renaming = null;
		}, 'Folder renamed.');

	let deleting = $state<Folder | null>(null);
	let confirmOpen = $state(false);
	const remove = (f: Folder) =>
		run(
			() => request('DELETE', `/albums/${albumId}/folders/${f.id}`),
			f.photoCount
				? `${f.name} deleted. Its photos are now without a folder.`
				: `${f.name} deleted.`
		);

	function consider(e: CustomEvent<DndEvent<Folder>>) {
		if (e.detail.info.trigger === TRIGGERS.DRAG_STARTED) dragging = true;
		folders = e.detail.items;
	}
	function finalize(e: CustomEvent<DndEvent<Folder>>) {
		folders = e.detail.items;
		if (e.detail.info.source === SOURCES.POINTER) dragging = false;
		void run(
			() =>
				request('PUT', `/albums/${albumId}/folders/order`, { folderIds: folders.map((f) => f.id) }),
			'New order saved.'
		);
	}
</script>

{#if looseCount}
	<p class="muted">{plural(looseCount, 'photo')} without a folder show first, without a heading.</p>
{/if}

<ul
	class="folders"
	aria-label="Folders"
	use:dragHandleZone={{ items: folders, flipDurationMs: 0, delayTouchStart: 200 }}
	onconsider={consider}
	onfinalize={finalize}
>
	{#each folders as folder (folder.id)}
		<li aria-label={folder.name}>
			<span class="handle" use:dragHandle aria-label="Drag to reorder {folder.name}">⠿</span>
			{#if renaming === folder.id}
				<form
					class="rename"
					onsubmit={(e) => {
						e.preventDefault();
						void rename(folder.id);
					}}
				>
					<label class="visually-hidden" for="rename-{folder.id}">New name for {folder.name}</label>
					<!-- svelte-ignore a11y_autofocus -->
					<input id="rename-{folder.id}" bind:value={renameTo} maxlength="100" required autofocus />
					<Button type="submit" variant="primary">Save</Button>
					<Button variant="quiet" onclick={() => (renaming = null)}>Cancel</Button>
				</form>
			{:else}
				<button type="button" class="name" onclick={() => show(`photos-${folder.id}`)}>
					<strong>{folder.name}</strong>
					<span class="muted">{plural(folder.photoCount, 'photo')}</span>
				</button>
				<span class="actions">
					<Button
						variant="quiet"
						aria-label="Rename {folder.name}"
						onclick={() => {
							renaming = folder.id;
							renameTo = folder.name;
						}}
					>
						Rename
					</Button>
					<Button
						variant="quiet"
						aria-label="Delete {folder.name}"
						onclick={() => {
							deleting = folder;
							confirmOpen = true;
						}}
					>
						Delete
					</Button>
				</span>
			{/if}
		</li>
	{/each}
</ul>

<form
	class="add"
	onsubmit={(e) => {
		e.preventDefault();
		void add();
	}}
>
	<label for="new-folder">New folder</label>
	<div class="row">
		<input
			id="new-folder"
			bind:value={newName}
			maxlength="100"
			placeholder="e.g. Ceremony"
			required
		/>
		<Button type="submit">Add folder</Button>
	</div>
</form>

<p class="muted">
	To move photos between folders, <a href={resolve('/(app)/albums/[id]', { id: albumId })}>
		arrange them on the album page
	</a>.
</p>
<p class="status" role="status">{message}</p>
{#if error}<p class="error" role="alert">{error}</p>{/if}

<Dialog bind:open={confirmOpen} title="Delete {deleting?.name ?? 'folder'}?">
	{#snippet children(close: () => void)}
		<p>
			{deleting?.photoCount
				? `Its ${plural(deleting.photoCount, 'photo')} stay in the album, without a folder.`
				: 'It has no photos.'}
		</p>
		<div class="dialog-actions">
			<Button onclick={close}>Cancel</Button>
			<Button
				variant="primary"
				onclick={() => {
					close();
					if (deleting) void remove(deleting);
				}}
			>
				Delete folder
			</Button>
		</div>
	{/snippet}
</Dialog>

<style>
	.folders {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px;
		min-height: 52px;
		padding: 4px 8px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
	}
	.handle {
		display: grid;
		place-items: center;
		width: 32px;
		height: 44px;
		color: var(--muted);
		cursor: grab;
	}
	.name {
		display: flex;
		flex: 1;
		justify-content: space-between;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		padding: 0 8px;
		border: 0;
		background: none;
		color: var(--fg);
		font: inherit;
		text-align: left;
		cursor: pointer;
	}
	.actions {
		display: flex;
	}
	.rename,
	.row {
		display: flex;
		flex: 1;
		flex-wrap: wrap;
		gap: 8px;
		align-items: center;
	}
	input {
		flex: 1;
		min-width: 160px;
		height: 44px;
		padding: 0 12px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
	}
	.add {
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.add label {
		font-weight: 600;
	}
	.muted {
		color: var(--muted);
	}
	.status {
		min-height: 1.5em;
		margin: 0;
		color: var(--muted);
	}
	.error {
		color: var(--danger);
	}
	.dialog-actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
	}
</style>

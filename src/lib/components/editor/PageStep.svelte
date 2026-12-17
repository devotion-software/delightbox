<script lang="ts">
	import { dragHandle, dragHandleZone, type DndEvent } from 'svelte-dnd-action';
	import type { BlockType, GalleryDesign } from '#lib/design/schema.ts';
	import { request } from '#lib/editor/request.ts';

	// Step 6: page blocks in order (drag, or keyboard) and shown or hidden; the welcome
	// message; the cover photo and the point of it that stays in view.

	/** Links are null for a file without a preview; such files cannot be the cover. */
	type Photo = { id: string; filename: string; thumbUrl: string | null; previewUrl: string | null };
	type Pickable = Photo & { thumbUrl: string; previewUrl: string };
	type Props = {
		design: GalleryDesign;
		albumId: string;
		photos: Photo[];
		cover: { photoId: string | null; focalX: number; focalY: number };
		changed: () => Promise<void>;
		focalMoved: (x: number, y: number) => void;
	};
	let { design = $bindable(), albumId, photos, cover, changed, focalMoved }: Props = $props();

	const LABEL: Record<BlockType, string> = {
		cover: 'Cover photo',
		title: 'Title',
		welcome: 'Welcome message',
		menu: 'Folder menu',
		buttons: 'Client buttons',
		photos: 'Photos'
	};
	type Item = { id: BlockType; visible: boolean };
	const items = $derived(design.blocks.map((b) => ({ id: b.type, visible: b.visible })));
	const update = (list: Item[]) =>
		(design.blocks = list.map((i) => ({ type: i.id, visible: i.visible })));
	const sort = (e: CustomEvent<DndEvent<Item>>) => update(e.detail.items);

	// Cover
	let error = $state('');
	let focal = $derived({ x: cover.focalX, y: cover.focalY });
	const pickable = $derived(
		photos.filter((p): p is Pickable => p.thumbUrl !== null && p.previewUrl !== null)
	);
	const coverPhoto = $derived(pickable.find((p) => p.id === cover.photoId) ?? null);
	let picking = $state(false);

	async function save(body: object) {
		error = '';
		try {
			await request('PUT', `/albums/${albumId}/cover`, body);
		} catch (e) {
			error = e instanceof Error ? e.message : 'Not saved.';
		}
	}
	async function choose(photoId: string) {
		picking = false;
		await save({ photoId, focalX: 50, focalY: 50 });
		await changed();
	}
	let timer: ReturnType<typeof setTimeout> | undefined;
	function moveFocal(x: number, y: number) {
		focal = {
			x: Math.max(0, Math.min(100, Math.round(x))),
			y: Math.max(0, Math.min(100, Math.round(y)))
		};
		focalMoved(focal.x, focal.y);
		clearTimeout(timer);
		timer = setTimeout(() => void save({ focalX: focal.x, focalY: focal.y }), 400);
	}
	function onclick(e: MouseEvent & { currentTarget: HTMLElement }) {
		const r = e.currentTarget.getBoundingClientRect();
		moveFocal(((e.clientX - r.left) / r.width) * 100, ((e.clientY - r.top) / r.height) * 100);
	}
	function onkeydown(e: KeyboardEvent) {
		const step = e.shiftKey ? 10 : 5;
		const moves: Record<string, [number, number]> = {
			ArrowLeft: [-step, 0],
			ArrowRight: [step, 0],
			ArrowUp: [0, -step],
			ArrowDown: [0, step]
		};
		const m = moves[e.key];
		if (!m) return;
		e.preventDefault();
		moveFocal(focal.x + m[0], focal.y + m[1]);
	}
</script>

<p class="muted">
	Drag to reorder, or use the handle with Space and the arrow keys. Untick to hide.
</p>
<ul
	class="blocks"
	aria-label="Page blocks"
	use:dragHandleZone={{ items, flipDurationMs: 0, delayTouchStart: 200 }}
	onconsider={sort}
	onfinalize={sort}
>
	{#each items as item (item.id)}
		<li aria-label={LABEL[item.id]}>
			<span class="handle" use:dragHandle aria-label="Drag to reorder {LABEL[item.id]}">⠿</span>
			<span class="name">{LABEL[item.id]}</span>
			<label class="show">
				<input
					type="checkbox"
					checked={item.visible}
					onchange={(e) =>
						update(
							items.map((i) => (i.id === item.id ? { ...i, visible: e.currentTarget.checked } : i))
						)}
				/>
				<span class="visually-hidden">Show {LABEL[item.id]}</span>
				<span aria-hidden="true">Show</span>
			</label>
		</li>
	{/each}
</ul>
{#if design.blocks.some((b) => b.type === 'buttons' && b.visible)}
	<p class="muted">
		Client buttons appear once downloads, favourites and prints are switched on for clients.
	</p>
{/if}

<label class="field" for="welcome">Welcome message</label>
<textarea
	id="welcome"
	bind:value={design.welcomeMessage}
	maxlength="1000"
	rows="4"
	aria-describedby="welcome-hint"></textarea>
<p id="welcome-hint" class="muted">
	{1000 - design.welcomeMessage.length} characters left. A blank line starts a new paragraph.
</p>

<h3>Cover photo</h3>
{#if coverPhoto}
	<p class="muted" id="focal-hint">
		Click the part of the photo that should always stay in view, or focus it and use the arrow keys.
	</p>
	<button
		type="button"
		class="focal"
		{onclick}
		{onkeydown}
		aria-label="Focal point: {focal.x}% across, {focal.y}% down"
		aria-describedby="focal-hint"
	>
		<img src={coverPhoto.previewUrl} alt="" />
		<span class="dot" style:left="{focal.x}%" style:top="{focal.y}%"></span>
	</button>
{:else}
	<p class="muted">No cover photo yet.</p>
{/if}
<button type="button" class="link" aria-expanded={picking} onclick={() => (picking = !picking)}>
	{coverPhoto ? 'Choose a different cover' : 'Choose a cover'}
</button>
{#if picking}
	<ul class="picker" aria-label="Choose a cover photo">
		{#each pickable as p (p.id)}
			<li>
				<button
					type="button"
					aria-label="Use {p.filename} as cover"
					aria-pressed={p.id === cover.photoId}
					onclick={() => choose(p.id)}
				>
					<img src={p.thumbUrl} alt="" loading="lazy" />
				</button>
			</li>
		{/each}
	</ul>
{/if}
{#if error}<p class="error" role="alert">{error}</p>{/if}

<style>
	.blocks {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.blocks li {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 48px;
		padding: 0 12px 0 4px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
	}
	.handle {
		display: grid;
		place-items: center;
		width: 36px;
		height: 44px;
		color: var(--muted);
		cursor: grab;
	}
	.name {
		flex: 1;
	}
	.show {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
		cursor: pointer;
	}
	.show input {
		flex: none;
		width: 24px;
		height: 24px;
		margin: 0;
		accent-color: var(--fg);
	}
	.field {
		font-weight: 600;
	}
	textarea {
		width: 100%;
		padding: 12px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
		resize: vertical;
	}
	h3 {
		margin: 8px 0 0;
		font-size: 15px;
	}
	.focal {
		position: relative;
		display: block;
		width: 100%;
		padding: 0;
		border: 0;
		border-radius: 8px;
		overflow: hidden;
		background: var(--soft);
		cursor: crosshair;
	}
	.focal img {
		display: block;
		width: 100%;
		max-height: 260px;
		object-fit: contain;
	}
	.dot {
		position: absolute;
		width: 24px;
		height: 24px;
		border: 3px solid #fff;
		border-radius: 50%;
		box-shadow: 0 0 0 2px #000;
		transform: translate(-50%, -50%);
		pointer-events: none;
	}
	.link {
		align-self: flex-start;
		min-height: 44px;
		padding: 0;
		border: 0;
		background: none;
		color: var(--fg);
		font: inherit;
		text-decoration: underline;
		cursor: pointer;
	}
	.picker {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(88px, 1fr));
		gap: 8px;
		max-height: 320px;
		margin: 0;
		padding: 4px;
		overflow-y: auto;
		list-style: none;
	}
	.picker button {
		display: block;
		width: 100%;
		padding: 0;
		border: 0;
		border-radius: 6px;
		overflow: hidden;
		background: var(--soft);
		cursor: pointer;
	}
	.picker button[aria-pressed='true'] {
		outline: 3px solid var(--fg);
		outline-offset: 2px;
	}
	.picker img {
		display: block;
		width: 100%;
		aspect-ratio: 1;
		object-fit: cover;
	}
	.muted {
		margin: 0;
		color: var(--muted);
		font-size: 13px;
	}
	.error {
		color: var(--danger);
	}
</style>

<script lang="ts">
	import type { GalleryDesign } from '#lib/design/schema.ts';
	import {
		STARTING_POINTS,
		startingDesign,
		type StartingPoint
	} from '#lib/design/starting-points.ts';
	import { request } from '#lib/editor/request.ts';
	import Button from '../admin/Button.svelte';
	import Dialog from '../admin/Dialog.svelte';

	// Step 2: a starting point or a saved preset. Picking one replaces the whole design except
	// the welcome message; every setting can still be changed afterwards.

	type Preset = { id: string; name: string; design: GalleryDesign };
	type Props = { design: GalleryDesign; presets: Preset[]; changed: () => Promise<void> };
	let { design = $bindable(), presets, changed }: Props = $props();

	const ABOUT: Record<StartingPoint, { name: string; text: string }> = {
		editorial: {
			name: 'Editorial',
			text: 'Classic serif title, centred, photos in flowing columns.'
		},
		studio: {
			name: 'Studio',
			text: 'Clean and modern, a side menu, tidy even grid with filenames.'
		},
		cinematic: {
			name: 'Cinematic',
			text: 'Dark, with the title over a large cover and photos in rows.'
		}
	};

	const same = (a: GalleryDesign, b: GalleryDesign) =>
		JSON.stringify({ ...a, welcomeMessage: '' }) === JSON.stringify({ ...b, welcomeMessage: '' });
	const use = (next: GalleryDesign) => {
		design = { ...structuredClone(next), welcomeMessage: design.welcomeMessage };
	};

	let error = $state('');
	let renaming = $state<Preset | null>(null);
	let renameTo = $state('');
	let renameOpen = $state(false);
	let deleting = $state<Preset | null>(null);
	let deleteOpen = $state(false);

	async function act(work: () => Promise<unknown>) {
		error = '';
		try {
			await work();
		} catch (e) {
			error = e instanceof Error ? e.message : 'That did not work.';
		}
		await changed();
	}
</script>

<p class="muted">
	This replaces your colours, fonts, layout and page blocks. Your welcome message stays.
</p>

<ul class="cards" aria-label="Starting points">
	{#each STARTING_POINTS as point (point)}
		{@const d = startingDesign(point)}
		{@const current = same(d, design)}
		<li>
			<span class="swatch" style:background={d.colors.background} style:color={d.colors.text}>
				<span style:font-family="'{d.fonts.heading} DB', serif">Aa</span>
			</span>
			<span class="about">
				<strong>{ABOUT[point].name}</strong>
				<span class="muted">{ABOUT[point].text}</span>
			</span>
			<Button
				variant={current ? 'secondary' : 'primary'}
				disabled={current}
				aria-label={current ? `${ABOUT[point].name} in use` : `Use ${ABOUT[point].name}`}
				onclick={() => use(d)}
			>
				{current ? 'In use' : 'Use'}
			</Button>
		</li>
	{/each}
</ul>

<h3>Your presets</h3>
{#if presets.length === 0}
	<p class="muted">
		None yet. Use “Save as preset” at the bottom to keep a design for other albums.
	</p>
{:else}
	<ul class="cards" aria-label="Your presets">
		{#each presets as preset (preset.id)}
			{@const current = same(preset.design, design)}
			<li>
				<span
					class="swatch"
					style:background={preset.design.colors.background}
					style:color={preset.design.colors.text}
				>
					<span style:font-family="'{preset.design.fonts.heading} DB', serif">Aa</span>
				</span>
				<span class="about"><strong>{preset.name}</strong></span>
				<span class="row">
					<Button
						variant={current ? 'secondary' : 'primary'}
						disabled={current}
						aria-label={current ? `${preset.name} in use` : `Use ${preset.name}`}
						onclick={() => use(preset.design)}
					>
						{current ? 'In use' : 'Use'}
					</Button>
					<Button
						variant="quiet"
						aria-label="Rename {preset.name}"
						onclick={() => {
							renaming = preset;
							renameTo = preset.name;
							renameOpen = true;
						}}
					>
						Rename
					</Button>
					<Button
						variant="quiet"
						aria-label="Delete {preset.name}"
						onclick={() => {
							deleting = preset;
							deleteOpen = true;
						}}
					>
						Delete
					</Button>
				</span>
			</li>
		{/each}
	</ul>
{/if}
{#if error}<p class="error" role="alert">{error}</p>{/if}

<Dialog bind:open={renameOpen} title="Rename preset">
	{#snippet children(close: () => void)}
		<form
			onsubmit={(e) => {
				e.preventDefault();
				close();
				const p = renaming;
				if (p) void act(() => request('PATCH', `/presets/${p.id}`, { name: renameTo }));
			}}
		>
			<label for="preset-rename">Name</label>
			<input id="preset-rename" bind:value={renameTo} maxlength="80" required />
			<div class="dialog-actions">
				<Button onclick={close}>Cancel</Button>
				<Button type="submit" variant="primary">Rename</Button>
			</div>
		</form>
	{/snippet}
</Dialog>

<Dialog bind:open={deleteOpen} title="Delete {deleting?.name ?? 'preset'}?">
	{#snippet children(close: () => void)}
		<p>Albums already using this design keep it.</p>
		<div class="dialog-actions">
			<Button onclick={close}>Cancel</Button>
			<Button
				variant="primary"
				onclick={() => {
					close();
					const p = deleting;
					if (p) void act(() => request('DELETE', `/presets/${p.id}`));
				}}
			>
				Delete preset
			</Button>
		</div>
	{/snippet}
</Dialog>

<style>
	.cards {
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
		gap: 12px;
		padding: 12px;
		border: 1px solid var(--line);
		border-radius: 12px;
	}
	.swatch {
		display: grid;
		flex: none;
		place-items: center;
		width: 56px;
		height: 56px;
		border: 1px solid var(--line);
		border-radius: 8px;
		font-size: 22px;
	}
	.about {
		display: flex;
		flex: 1;
		flex-direction: column;
		min-width: 160px;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 4px;
	}
	h3 {
		margin: 8px 0 0;
		font-size: 15px;
	}
	.muted {
		margin: 0;
		color: var(--muted);
	}
	.error {
		color: var(--danger);
	}
	form {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}
	input {
		height: 44px;
		padding: 0 12px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
	}
	.dialog-actions {
		display: flex;
		justify-content: flex-end;
		gap: 8px;
		margin-top: 8px;
	}
</style>

<script lang="ts">
	import type { GalleryDesign } from '#lib/design/schema.ts';
	import Choice from './Choice.svelte';
	import Slider from './Slider.svelte';

	// Step 5: grid, alignment, menu and title position, then the sizes that apply to them.

	let { design = $bindable() }: { design: GalleryDesign } = $props();
	const rows = $derived(design.grid === 'masonry' && design.masonryDirection === 'rows');
</script>

<Choice
	legend="Grid"
	options={[
		{ value: 'even', label: 'Even' },
		{ value: 'masonry', label: 'Masonry' }
	]}
	bind:value={design.grid}
	hint={design.grid === 'even'
		? 'Equal tiles, cropped to portrait.'
		: 'Every photo whole, at its own shape.'}
/>
{#if design.grid === 'masonry'}
	<Choice
		legend="Masonry direction"
		options={[
			{ value: 'columns', label: 'Columns' },
			{ value: 'rows', label: 'Rows' }
		]}
		bind:value={design.masonryDirection}
	/>
{/if}
<Choice
	legend="Text alignment"
	options={[
		{ value: 'left', label: 'Left' },
		{ value: 'center', label: 'Centre' },
		{ value: 'right', label: 'Right' }
	]}
	bind:value={design.align}
/>
<Choice
	legend="Folder menu"
	options={[
		{ value: 'top', label: 'Top' },
		{ value: 'side', label: 'Side' }
	]}
	bind:value={design.menu}
/>
<Choice
	legend="Title position"
	options={[
		{ value: 'below-cover', label: 'Below cover' },
		{ value: 'on-cover', label: 'On cover' }
	]}
	bind:value={design.titlePosition}
/>

<div class="sliders">
	<Slider label="Title size" min={20} max={80} bind:value={design.titleSize} />
	{#if !rows}
		<Slider
			label={design.grid === 'even' ? 'Photos per row' : 'Columns'}
			min={1}
			max={5}
			unit=""
			bind:value={design.columns}
		/>
	{:else}
		<Slider label="Row height" min={100} max={320} bind:value={design.photoHeight} />
	{/if}
	<Slider label="Space between photos" min={0} max={32} bind:value={design.gap} />
	<Slider label="Corner rounding" min={0} max={24} bind:value={design.radius} />
	<Slider label="Cover height" min={160} max={480} bind:value={design.coverHeight} />
</div>

<fieldset class="checks">
	<legend>Show</legend>
	<label><input type="checkbox" bind:checked={design.showDate} /> Shoot date</label>
	<label>
		<input type="checkbox" bind:checked={design.showFilenames} /> Filenames under photos
	</label>
	<label><input type="checkbox" bind:checked={design.showCounts} /> Photo counts</label>
</fieldset>

<style>
	.sliders {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.checks {
		display: flex;
		flex-direction: column;
		margin: 0;
		padding: 0;
		border: 0;
	}
	.checks legend {
		margin-bottom: 4px;
		font-weight: 600;
	}
	.checks label {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 44px;
		cursor: pointer;
	}
	.checks input {
		flex: none;
		width: 24px;
		height: 24px;
		margin: 0;
		accent-color: var(--fg);
	}
</style>

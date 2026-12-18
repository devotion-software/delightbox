<script lang="ts">
	import {
		KIND_LABELS,
		METADATA_KINDS,
		PRESETS,
		presetOf,
		type MetadataKind,
		type Preset
	} from '#lib/metadata/kinds.ts';

	// Which metadata is removed from files before upload (owner, 17 Dec 2026): three presets,
	// or the kinds one by one. Posts `metadataRemove` once per chosen kind; the form around it
	// saves on change. Used for an album and for the account's default.
	type Props = { value: readonly MetadataKind[]; name?: string };
	let { value, name = 'metadataRemove' }: Props = $props();

	let chosen = $derived<MetadataKind[]>([...value]);
	let preset = $derived<Preset>(presetOf(value));
	const id = $props.id();

	const CHOICES: { value: Preset; label: string; hint: string }[] = [
		{
			value: 'location',
			label: 'Remove location',
			hint: 'Where photos were taken: GPS positions and place names.'
		},
		{ value: 'all', label: 'Remove everything', hint: 'All the kinds listed below.' },
		{ value: 'keep', label: 'Keep everything', hint: 'Files go up exactly as they are.' },
		{ value: 'custom', label: 'Choose', hint: 'Pick the kinds to remove.' }
	];

	function pick(p: Preset) {
		preset = p;
		if (p !== 'custom') chosen = [...PRESETS[p]];
	}
</script>

<fieldset class="presets">
	<legend class="visually-hidden">Metadata to remove</legend>
	{#each CHOICES as choice (choice.value)}
		<label class="choice">
			<input
				type="radio"
				name="{id}-preset"
				value={choice.value}
				checked={preset === choice.value}
				onchange={() => pick(choice.value)}
			/>
			<span>
				<strong>{choice.label}</strong>
				<span class="muted">{choice.hint}</span>
			</span>
		</label>
	{/each}
</fieldset>

<fieldset class="kinds" disabled={preset !== 'custom'} aria-describedby="{id}-raw">
	<legend>Removed</legend>
	{#each METADATA_KINDS as kind (kind)}
		<label>
			<input type="checkbox" {name} value={kind} bind:group={chosen} />
			{KIND_LABELS[kind]}
		</label>
	{/each}
</fieldset>
<!-- Outside the fieldset: disabled controls (and those in a disabled fieldset) are not posted.
	The preset's kinds, and a marker so an empty list means "keep everything". -->
{#if preset !== 'custom'}
	{#each chosen as kind (kind)}<input type="hidden" {name} value={kind} />{/each}
{/if}
<input type="hidden" name="{name}Sent" value="1" />
<p class="muted" id="{id}-raw">
	Colour profiles and which way up a photo goes are always kept. Raw camera files always keep camera
	settings and maker notes, which raw software needs, and only location can be removed from videos.
	Some file types (such as PDF) cannot be changed and go up as they are.
</p>

<style>
	fieldset {
		border: 0;
		padding: 0;
		margin: 0;
		display: grid;
		gap: 8px;
	}
	label {
		display: flex;
		gap: 10px;
		align-items: flex-start;
		cursor: pointer;
	}
	input[type='radio'],
	input[type='checkbox'] {
		flex: none;
		width: 24px;
		height: 24px;
		margin: 2px 0 0;
		accent-color: var(--fg);
	}
	.choice > span {
		display: grid;
	}
	.kinds:disabled label {
		opacity: 0.6;
	}
	legend {
		font-weight: 600;
		margin-bottom: 4px;
	}
	.muted {
		color: var(--muted);
		margin: 0;
	}
</style>

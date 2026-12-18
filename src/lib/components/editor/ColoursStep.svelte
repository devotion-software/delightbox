<script lang="ts" generics="D extends Pick<GalleryDesign, 'colors'>">
	import { contrastWarnings } from '#lib/design/colour.ts';
	import type { GalleryDesign } from '#lib/design/schema.ts';

	// Step 3: background, text and accent, with quick colour sets from the mockups and a
	// warning when text or buttons would be hard to read.

	let { design = $bindable(), brandColour = null }: { design: D; brandColour?: string | null } =
		$props();

	const BASE_SETS = [
		{ name: 'Paper', background: '#ffffff', text: '#161616' },
		{ name: 'Graphite', background: '#121212', text: '#f2f2f0' },
		{ name: 'Sand', background: '#f3eee6', text: '#2a241d' },
		{ name: 'Sage', background: '#eef1ec', text: '#1f2a22' }
	];
	// "Your brand": white with the studio's colour for buttons (from the branding page).
	const SETS = $derived(
		(brandColour
			? [{ name: 'Your brand', background: '#ffffff', text: '#161616', accent: brandColour }]
			: []
		).concat(BASE_SETS.map((s) => ({ ...s, accent: s.text })))
	);
	const ROWS = [
		{ key: 'background', label: 'Background' },
		{ key: 'text', label: 'Text' },
		{ key: 'accent', label: 'Buttons and accents' }
	] as const;
	const HEX = /^#[0-9a-f]{6}$/i;

	// What is typed in the hex boxes; applied once it is a whole colour.
	let typed = $derived<Record<string, string>>({ ...design.colors });
	function type(key: 'background' | 'text' | 'accent', value: string) {
		typed[key] = value;
		if (HEX.test(value)) design.colors[key] = value.toLowerCase();
	}

	const warnings = $derived(contrastWarnings(design.colors));
</script>

<fieldset>
	<legend>Colour sets</legend>
	<div class="sets">
		{#each SETS as set (set.name)}
			<button
				type="button"
				onclick={() =>
					(design.colors = { background: set.background, text: set.text, accent: set.accent })}
			>
				<span class="dot" style:background={set.background} style:border-color={set.accent}></span>
				{set.name}
			</button>
		{/each}
	</div>
</fieldset>

{#each ROWS as row (row.key)}
	<div class="colour">
		<label for="hex-{row.key}">{row.label}</label>
		<span class="inputs">
			<input
				id="hex-{row.key}"
				class="hex"
				value={typed[row.key]}
				oninput={(e) => type(row.key, e.currentTarget.value)}
				maxlength="9"
				spellcheck="false"
				aria-invalid={!HEX.test(typed[row.key] ?? '')}
				aria-describedby="hex-help"
			/>
			<input
				type="color"
				aria-label="{row.label} colour picker"
				value={design.colors[row.key]}
				oninput={(e) => type(row.key, e.currentTarget.value)}
			/>
		</span>
	</div>
{/each}
<p id="hex-help" class="muted">Type a 6-digit hex colour like #1a1a1a, or use the picker.</p>

<div role="status">
	{#if warnings.length}
		<p class="warning">
			{#if warnings.includes('text')}Some clients may struggle to read text in these colours.{/if}
			{#if warnings.includes('accent')}
				Buttons and accents are hard to see on this background.{/if}
		</p>
	{/if}
</div>

<style>
	fieldset {
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		margin-bottom: 8px;
		font-weight: 600;
	}
	.sets {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.sets button {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: 44px;
		padding: 0 16px;
		border: 1px solid var(--line);
		border-radius: 22px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
		cursor: pointer;
	}
	.dot {
		width: 16px;
		height: 16px;
		border: 2px solid;
		border-radius: 50%;
	}
	.colour {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px;
		min-height: 48px;
	}
	.inputs {
		display: flex;
		gap: 8px;
		align-items: center;
	}
	.hex {
		width: 110px;
		height: 44px;
		padding: 0 12px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
		font-variant-numeric: tabular-nums;
	}
	.hex[aria-invalid='true'] {
		border-color: var(--danger);
	}
	input[type='color'] {
		width: 56px;
		height: 44px;
		padding: 2px;
		border: 1px solid var(--line);
		border-radius: 8px;
		background: none;
		cursor: pointer;
	}
	.muted {
		margin: 0;
		color: var(--muted);
		font-size: 13px;
	}
	.warning {
		margin: 0;
		padding: 12px 16px;
		border-radius: 12px;
		background: #fdf0d5;
		color: #5c3d00;
	}
</style>

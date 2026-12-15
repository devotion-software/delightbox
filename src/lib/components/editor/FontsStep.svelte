<script lang="ts">
	import { fontStack } from '#lib/design/fonts.ts';
	import { LIBRARY_FONTS, type GalleryDesign } from '#lib/design/schema.ts';

	// Step 4: heading and body fonts, each choice shown in its own font.

	let { design = $bindable(), title }: { design: GalleryDesign; title: string } = $props();
	const groups = $derived([
		{ key: 'heading', legend: 'Heading font', sample: title },
		{ key: 'body', legend: 'Body font', sample: 'Thank you for having us. Enjoy your photos.' }
	] as const);
</script>

{#each groups as g (g.key)}
	<fieldset>
		<legend>{g.legend}</legend>
		<div class="fonts">
			{#each LIBRARY_FONTS as font (font)}
				<label class:on={design.fonts[g.key] === font}>
					<input type="radio" name="font-{g.key}" value={font} bind:group={design.fonts[g.key]} />
					<span class="name">{font}</span>
					<span class="sample" style:font-family={fontStack(font)}>{g.sample}</span>
				</label>
			{/each}
		</div>
	</fieldset>
{/each}
{#if design.fonts.heading.startsWith('upload:') || design.fonts.body.startsWith('upload:')}
	<p class="muted">Uploaded fonts are coming soon; until then a standard font is shown.</p>
{/if}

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
	.fonts {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
		gap: 8px;
	}
	label {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 12px;
		border: 1px solid var(--line);
		border-radius: 12px;
		cursor: pointer;
	}
	label.on {
		border-color: var(--fg);
		box-shadow: inset 0 0 0 1px var(--fg);
	}
	label:focus-within {
		outline: 3px solid var(--focus);
		outline-offset: 2px;
	}
	input {
		position: absolute;
		inset: 0;
		margin: 0;
		opacity: 0;
		cursor: pointer;
	}
	.name {
		color: var(--muted);
		font-size: 12px;
	}
	.sample {
		overflow: hidden;
		font-size: 20px;
		line-height: 1.2;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.muted {
		color: var(--muted);
	}
</style>

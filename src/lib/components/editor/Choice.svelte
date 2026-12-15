<script lang="ts" generics="T extends string">
	// A set of options shown as chips: really radio buttons, so arrow keys and screen readers
	// work as they do for any radio group.
	type Option = { value: T; label: string; disabled?: boolean };
	let {
		legend,
		options,
		value = $bindable(),
		hint
	}: { legend: string; options: Option[]; value: T; hint?: string } = $props();
	const name = $props.id();
</script>

<fieldset>
	<legend>{legend}</legend>
	<div class="chips">
		{#each options as o (o.value)}
			<label class="chip" class:on={value === o.value} class:disabled={o.disabled}>
				<input type="radio" {name} value={o.value} bind:group={value} disabled={o.disabled} />
				{o.label}
			</label>
		{/each}
	</div>
	{#if hint}<p class="hint">{hint}</p>{/if}
</fieldset>

<style>
	fieldset {
		margin: 0;
		padding: 0;
		border: 0;
	}
	legend {
		margin-bottom: 8px;
		padding: 0;
		font-weight: 600;
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.chip {
		position: relative;
		display: inline-flex;
		align-items: center;
		height: 44px;
		padding: 0 16px;
		border: 1px solid var(--line);
		border-radius: 22px;
		cursor: pointer;
	}
	.chip.on {
		border-color: var(--fg);
		background: var(--fg);
		color: var(--bg);
	}
	.chip.disabled {
		color: var(--muted);
		cursor: not-allowed;
	}
	.chip:focus-within {
		outline: 3px solid var(--focus);
		outline-offset: 2px;
	}
	input {
		position: absolute;
		inset: 0;
		margin: 0;
		opacity: 0;
		cursor: inherit;
	}
	.hint {
		margin: 8px 0 0;
		color: var(--muted);
		font-size: 13px;
	}
</style>

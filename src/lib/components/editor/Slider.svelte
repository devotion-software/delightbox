<script lang="ts">
	let {
		label,
		min,
		max,
		value = $bindable(),
		unit = 'px'
	}: { label: string; min: number; max: number; value: number; unit?: string } = $props();
	const id = $props.id();
</script>

<div class="slider">
	<span class="row">
		<label for={id}>{label}</label>
		<output for={id}>{value}{unit}</output>
	</span>
	<input {id} type="range" {min} {max} step="1" bind:value />
</div>

<style>
	.row {
		display: flex;
		justify-content: space-between;
	}
	output {
		color: var(--muted);
		font-variant-numeric: tabular-nums;
	}
	input {
		width: 100%;
		height: 44px;
		margin: 0;
		accent-color: var(--fg);
	}
</style>

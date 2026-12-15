<script lang="ts">
	import type { HTMLInputAttributes } from 'svelte/elements';

	type Props = Omit<HTMLInputAttributes, 'value' | 'id'> & {
		label: string;
		hint?: string;
		error?: string | null;
		value?: string;
		input?: HTMLInputElement;
		code?: boolean;
		id?: string;
	};
	let {
		label,
		hint,
		error = null,
		value = $bindable(''),
		input = $bindable(),
		code = false,
		id: givenId,
		...rest
	}: Props = $props();

	const uid = $props.id();
	const id = $derived(givenId ?? uid);
	const hintId = $derived(`${id}-hint`);
	const errorId = $derived(`${id}-error`);
	const describedBy = $derived(
		[hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') || undefined
	);
</script>

<div class="field">
	<label for={id}>{label}</label>
	{#if hint}<p class="hint" id={hintId}>{hint}</p>{/if}
	<input
		{id}
		class:code
		bind:value
		bind:this={input}
		aria-invalid={error ? true : undefined}
		aria-describedby={describedBy}
		{...rest}
	/>
	{#if error}<p class="error" id={errorId}>{error}</p>{/if}
</div>

<style>
	.field {
		display: grid;
		gap: 6px;
	}
	label {
		font-weight: 600;
	}
	.hint,
	.error {
		margin: 0;
		font-size: 14px;
	}
	.hint {
		color: var(--muted);
	}
	.error {
		color: var(--danger);
	}
	input {
		width: 100%;
		min-height: 48px;
		padding: 0 14px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
		font-size: 16px; /* 16px stops iOS zooming into the field */
	}
	input[aria-invalid='true'] {
		border-color: var(--danger);
	}
	.code {
		font-family: ui-monospace, Menlo, monospace;
		font-size: 24px;
		letter-spacing: 0.4em;
		text-align: center;
	}
</style>

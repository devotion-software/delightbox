<script lang="ts">
	import { enhance } from '$app/forms';
	import Button from '#lib/components/admin/Button.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import type { Theme } from '#lib/theme.ts';
	import type { PageProps } from './$types';

	// The theme of the photographer's own screens, saved in a cookie by /theme (no cookie: follow
	// the device). Galleries have their own design and are not affected.
	let { data }: PageProps = $props();
	let theme = $derived<Theme>(data.theme);
	let saved = $state(false);

	const CHOICES: { value: Theme; label: string; hint: string }[] = [
		{ value: 'system', label: 'Match this device', hint: 'Light or dark, as your device is set.' },
		{ value: 'light', label: 'Light', hint: 'Always light.' },
		{ value: 'dark', label: 'Dark', hint: 'Always dark.' }
	];
</script>

<svelte:head><title>Appearance · {data.appName}</title></svelte:head>

<div class="page">
	<h1>Appearance</h1>
	<p class="muted">
		How {data.appName} looks to you on this device. Your galleries keep their own design.
	</p>

	<form
		method="POST"
		action="/theme"
		class="stack"
		use:enhance={() => {
			saved = false;
			return async ({ update }) => {
				await update({ reset: false });
				saved = true;
			};
		}}
	>
		<input type="hidden" name="back" value="/account/appearance" />
		<fieldset>
			<legend>Theme</legend>
			{#each CHOICES as choice (choice.value)}
				<label class="choice">
					<input
						type="radio"
						name="theme"
						value={choice.value}
						bind:group={theme}
						onchange={(e) => e.currentTarget.form?.requestSubmit()}
					/>
					<span>
						<strong>{choice.label}</strong>
						<span class="muted">{choice.hint}</span>
					</span>
				</label>
			{/each}
		</fieldset>
		<noscript><Button type="submit" variant="primary">Save</Button></noscript>
		{#if saved}<Notice kind="ok"><p>Saved.</p></Notice>{/if}
	</form>
</div>

<style>
	.page {
		max-width: 680px;
		display: grid;
		gap: 16px;
	}
	.page > :global(*) {
		margin: 0;
	}
	.muted {
		color: var(--muted);
	}
	.stack {
		display: grid;
		gap: 16px;
	}
	.stack > :global(*) {
		margin: 0;
	}
	fieldset {
		margin: 0;
		padding: 0;
		border: 0;
		display: grid;
		gap: 8px;
	}
	legend {
		padding: 0 0 8px;
		font-weight: 600;
	}
	.choice {
		display: flex;
		gap: 12px;
		align-items: flex-start;
		padding: 14px 16px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
		cursor: pointer;
	}
	.choice:has(input:checked) {
		border-color: var(--fg);
	}
	.choice input {
		width: 24px;
		height: 24px;
		margin: 0;
		flex: none;
	}
	.choice > span {
		display: grid;
		gap: 2px;
	}
</style>

<script lang="ts">
	import { REPORT_CATEGORIES } from '#lib/reports.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const values = $derived(form && 'values' in form ? form.values : null);
	const fields = $derived<Record<string, string>>(
		(form && 'fields' in form ? form.fields : undefined) ?? {}
	);
</script>

<svelte:head>
	<title>Report a gallery</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<main>
	<h1>Report a gallery</h1>
	{#if form && 'sent' in form && form.sent}
		<p role="status">
			Thank you. We have your report and will look at it. The photographer is not told who sent it.
		</p>
	{:else}
		<p class="muted">
			Gallery by {data.studio}. Tell us what is wrong and we will look at it. The photographer is
			not told who reported it. If someone is in immediate danger, contact the police.
		</p>
		{#if form && 'error' in form}<p class="error" role="alert">{form.error}</p>{/if}
		<form method="POST" novalidate>
			<fieldset aria-describedby={fields.category ? 'category-error' : undefined}>
				<legend>What is the problem?</legend>
				{#each Object.entries(REPORT_CATEGORIES) as [value, label] (value)}
					<label class="choice">
						<input
							type="radio"
							name="category"
							{value}
							checked={values?.category === value}
							required
						/>
						{label}
					</label>
				{/each}
				{#if fields.category}
					<p class="error" id="category-error">Choose what the problem is</p>
				{/if}
			</fieldset>
			<label for="details">What did you see? Which photos?</label>
			<textarea
				id="details"
				name="details"
				rows="6"
				maxlength="2000"
				required
				aria-invalid={fields.details ? 'true' : undefined}
				aria-describedby={fields.details ? 'details-error' : undefined}
				>{values?.details ?? ''}</textarea
			>
			{#if fields.details}<p class="error" id="details-error">{fields.details}</p>{/if}
			<label for="email">Your email, if you would like a reply (optional)</label>
			<input
				id="email"
				name="email"
				type="email"
				autocomplete="email"
				value={values?.reporterEmail ?? ''}
				aria-invalid={fields.reporterEmail ? 'true' : undefined}
				aria-describedby={fields.reporterEmail ? 'email-error' : undefined}
			/>
			{#if fields.reporterEmail}<p class="error" id="email-error">Check this email address</p>{/if}
			<button type="submit">Send report</button>
		</form>
	{/if}
</main>

<style>
	:global(body) {
		margin: 0;
		font-family: system-ui, sans-serif;
		color: #161616;
		background: #ffffff;
	}
	main {
		max-width: 560px;
		margin: 0 auto;
		padding: 48px 24px;
	}
	h1 {
		margin: 0 0 12px;
		font-size: 28px;
	}
	.muted {
		color: #5f5f5f;
	}
	form {
		display: grid;
		gap: 8px;
		margin-top: 24px;
	}
	fieldset {
		margin: 0 0 16px;
		padding: 0;
		border: 0;
		display: grid;
		gap: 4px;
	}
	legend {
		margin-bottom: 8px;
		font-weight: 600;
	}
	.choice {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
	}
	.choice input {
		width: 24px;
		height: 24px;
		margin: 0;
	}
	label[for] {
		font-weight: 600;
		margin-top: 8px;
	}
	textarea,
	input[type='email'] {
		padding: 12px;
		border: 1px solid #8a8a8a;
		border-radius: 10px;
		font: inherit;
	}
	input[type='email'] {
		min-height: 44px;
	}
	button {
		justify-self: start;
		min-height: 48px;
		margin-top: 16px;
		padding: 0 24px;
		border: 0;
		border-radius: 999px;
		background: #161616;
		color: #ffffff;
		font: inherit;
		font-weight: 600;
		cursor: pointer;
	}
	.error {
		margin: 0;
		color: #b3261e;
	}
	:focus-visible {
		outline: 3px solid #2b59c3;
		outline-offset: 2px;
	}
</style>

<script lang="ts">
	import { addMonths, longDate, ukToday } from '#lib/expiry.ts';
	import { request } from '#lib/editor/request.ts';
	import { isExpired } from '#lib/format.ts';

	// Album expiry (step 20): Never, or the last UK day the gallery opens. Saved through the
	// albums API as soon as it changes. Used in the editor's last step and on the album page.

	type Props = {
		albumId: string;
		/** The saved last day, YYYY-MM-DD, or null for never. */
		expiresOn: string | null;
		/** When it stops opening, or null. */
		expiresAt: string | Date | null;
		/** When an expired album is deleted for good, or null. */
		deletesAt: string | Date | null;
		onsaved?: () => void;
	};
	let { albumId, expiresOn, expiresAt, deletesAt, onsaved = () => {} }: Props = $props();

	const today = ukToday();
	// svelte-ignore state_referenced_locally
	let saved = $state(expiresOn);
	// svelte-ignore state_referenced_locally
	let mode = $state<'never' | 'date'>(expiresOn ? 'date' : 'never');
	// svelte-ignore state_referenced_locally
	let day = $state(expiresOn ?? addMonths(today, 6));
	let status = $state('');
	let error = $state('');

	// svelte-ignore state_referenced_locally
	let expired = $state(isExpired(expiresAt));
	const uid = $props.id();

	async function save(next: string | null) {
		error = '';
		if (next !== null && !/^\d{4}-\d{2}-\d{2}$/.test(next)) return;
		if (next !== null && next < today) {
			error = 'Choose a date from today on.';
			return;
		}
		if (next === saved) return;
		status = 'Saving…';
		try {
			await request('PATCH', `/albums/${albumId}`, { expiresOn: next });
			saved = next;
			// Dates are from today on, so it opens again (or never expires).
			expired = false;
			status = next ? `Saved. Clients can open it until the end of ${longDate(next)}.` : 'Saved.';
			onsaved();
		} catch (e) {
			status = '';
			error = e instanceof Error ? e.message : 'Not saved.';
		}
	}

	function choose(next: 'never' | 'date') {
		mode = next;
		void save(next === 'never' ? null : day);
	}

	function pick(months: number) {
		day = addMonths(today, months);
		void save(day);
	}
</script>

<fieldset class="expiry" aria-describedby="{uid}-state">
	<legend>Expiry</legend>
	<p class="state" id="{uid}-state">
		{#if expired && deletesAt}
			<strong>Expired.</strong> Clients can no longer open it. It will be deleted for good on
			{longDate(ukToday(new Date(deletesAt)))} unless you choose a later date or Never.
		{:else if saved}
			Clients can open it until the end of {longDate(saved)} (UK time). You get an email 14 days before.
		{:else}
			The gallery stays open until you unpublish or delete it.
		{/if}
	</p>
	<div class="row">
		<label class="radio">
			<input
				type="radio"
				name="{uid}-mode"
				checked={mode === 'never'}
				onchange={() => choose('never')}
			/>
			Never
		</label>
		<label class="radio">
			<input
				type="radio"
				name="{uid}-mode"
				checked={mode === 'date'}
				onchange={() => choose('date')}
			/>
			On a date
		</label>
	</div>
	{#if mode === 'date'}
		<div class="row">
			<label class="date">
				<span>Last day it opens</span>
				<input
					type="date"
					min={today}
					bind:value={day}
					onchange={() => void save(day)}
					aria-invalid={error ? true : undefined}
					aria-describedby={error ? `${uid}-error` : undefined}
				/>
			</label>
		</div>
		<div class="row" role="group" aria-label="Quick choices">
			<button type="button" onclick={() => pick(3)}>3 months</button>
			<button type="button" onclick={() => pick(6)}>6 months</button>
			<button type="button" onclick={() => pick(12)}>1 year</button>
		</div>
	{/if}
	{#if error}<p class="error" id="{uid}-error" role="alert">{error}</p>{/if}
	<p class="status" role="status">{status}</p>
</fieldset>

<style>
	fieldset {
		display: grid;
		gap: 12px;
		margin: 0;
		padding: 0;
		border: 0;
		min-width: 0;
	}
	legend {
		margin-bottom: 8px;
		padding: 0;
		font-weight: 600;
	}
	.state,
	.status {
		margin: 0;
		color: var(--muted);
	}
	.state strong {
		color: var(--danger, #b3261e);
	}
	.status:empty {
		display: none;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 20px;
	}
	.radio {
		display: flex;
		align-items: center;
		gap: 8px;
		min-height: 44px;
	}
	.radio input {
		width: 24px;
		height: 24px;
		margin: 0;
	}
	.date {
		display: grid;
		gap: 6px;
	}
	.date input {
		min-height: 48px;
		padding: 0 12px;
		border: 1px solid var(--field-line, #8a8a86);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
	}
	button {
		min-height: 44px;
		padding: 0 16px;
		border: 1px solid var(--line);
		border-radius: 999px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
		cursor: pointer;
	}
	button:focus-visible,
	input:focus-visible {
		outline: 3px solid var(--focus, #2f5bd3);
		outline-offset: 2px;
	}
	.error {
		margin: 0;
		color: var(--danger, #b3261e);
		font-size: 14px;
	}
</style>

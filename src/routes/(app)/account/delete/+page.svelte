<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import Button from '#lib/components/admin/Button.svelte';
	import Field from '#lib/components/admin/Field.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import { formatBytes } from '#lib/format.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const d = $derived(data.deletion);
	const codeSent = $derived(Boolean(form && 'codeSent' in form && form.codeSent));
	let busy = $state(false);

	const submitting = () => {
		busy = true;
		return async ({ update }: { update: () => Promise<void> }) => {
			await update();
			busy = false;
		};
	};
	const plural = (n: number, one: string, many = `${one}s`) =>
		`${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;
</script>

<svelte:head><title>Delete account · {data.appName}</title></svelte:head>

<div class="page">
	<h1>Delete your account</h1>

	<section aria-labelledby="what-heading">
		<h2 id="what-heading">What is deleted</h2>
		<ul>
			<li>
				{plural(d.albums, 'album')} and {plural(d.photos, 'photo')} ({formatBytes(d.storedBytes)}),
				including Recently deleted
			</li>
			<li>Every gallery: links you have shared stop working at once</li>
			{#if d.orders > 0}
				<li>
					{plural(d.orders, 'order')}{d.ordersWaiting > 0
						? `, ${d.ordersWaiting} still waiting`
						: ''}: buyers' order links and downloads stop working at once
				</li>
			{/if}
			<li>Your branding, fonts, watermarks, presets and favourites lists</li>
			<li>Your sign-in, passkeys and this account's emails</li>
		</ul>
		<p>This cannot be undone. Backups that still hold your photos are deleted within 30 days.</p>
		{#if d.stripeConnected}
			<p class="muted">
				Your Stripe account stays yours: we only forget the connection. Refunds after you delete
				your account are made in your Stripe Dashboard.
			</p>
		{/if}
		<p class="muted">
			Storage up to today is billed now: the rest of this month counts as nothing stored, and last
			month if it hasn't been billed yet. Bills below the £1 minimum are free. Stripe keeps your
			past invoices.
		</p>
	</section>

	<p>
		Want a copy first? <a href={resolve('/(app)/account/export')}>
			Export your photos and records
		</a>.
	</p>

	<section aria-labelledby="confirm-heading">
		<h2 id="confirm-heading">Confirm</h2>
		{#if form && 'error' in form && form.error}
			<Notice kind="error"><p>{form.error}</p></Notice>
		{/if}
		{#if d.refusal}
			<Notice kind="error"><p>{d.refusal.message}</p></Notice>
			{#if d.refusal.code === 'payment_overdue'}
				<a class="link" href={resolve('/(app)/account/billing')}>Go to Billing</a>
			{/if}
		{:else if !codeSent}
			<p>We'll email you a code to confirm it's you.</p>
			<form method="POST" action="?/sendCode" use:enhance={submitting}>
				<Button type="submit" variant="danger" disabled={busy}>Email me a code</Button>
			</form>
		{:else}
			<p role="status">
				We've emailed you a code. It works for {d.codeMinutes} minutes.
			</p>
			<form method="POST" action="?/confirm" use:enhance={submitting} class="stack">
				<Field
					label="Code"
					name="code"
					code
					inputmode="numeric"
					autocomplete="one-time-code"
					maxlength={7}
					required
					error={form && 'codeError' in form ? form.codeError : null}
				/>
				<Button type="submit" variant="danger" disabled={busy}>
					{busy ? 'Deleting…' : 'Delete my account for good'}
				</Button>
			</form>
			<form method="POST" action="?/sendCode" use:enhance={submitting}>
				<Button type="submit" variant="quiet" disabled={busy}>Send a new code</Button>
			</form>
		{/if}
	</section>
</div>

<style>
	.page {
		max-width: 680px;
	}
	section {
		margin-top: 40px;
		display: grid;
		gap: 16px;
		justify-items: start;
	}
	section > :global(*) {
		margin: 0;
	}
	ul {
		padding-left: 20px;
		display: grid;
		gap: 6px;
	}
	.muted {
		color: var(--muted);
	}
	.stack {
		display: grid;
		gap: 16px;
		width: min(100%, 320px);
	}
	.link {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
</style>

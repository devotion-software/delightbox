<script lang="ts">
	import { enhance } from '$app/forms';
	import Button from '#lib/components/admin/Button.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import { penceToPounds } from '#lib/prices.ts';
	import { SELLING_BLOCK_MESSAGES } from '#lib/selling.ts';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();
	const s = $derived(data.selling);
	// The choice shows its section at once; it is saved with the form.
	let online = $derived(s.onlinePayment ? 'on' : 'off');
	let confirmingDisconnect = $state(false);

	const STATUS = {
		details_needed: 'Stripe needs a few details before you can take payments.',
		pending: 'Stripe is checking your details. This usually takes a few minutes.',
		active: 'Connected. Clients can pay you online.',
		restricted: 'Stripe has paused card payments on your account.'
	} as const;
</script>

<svelte:head><title>Selling · {data.appName}</title></svelte:head>

<div class="page">
	<h1>Selling</h1>
	<p class="muted">
		How clients pay you for downloads and prints. You are the seller: payments go to you, and
		{data.appName} takes no commission.
	</p>

	<form method="POST" action="?/enabled" use:enhance class="switch" aria-labelledby="sell-heading">
		<h2 id="sell-heading">Sell from your galleries</h2>
		{#if form?.form === 'enabled' && 'error' in form}
			<Notice kind="error"><p>{form.error}</p></Notice>
		{/if}
		{#if s.sellingEnabled}
			<p class="muted">
				Only delivering photos? Turn selling off and {data.appName} becomes a simple gallery site: no
				orders, prices or payment screens. Paid albums show their photos to view only until you turn it
				back on, with their prices kept.
			</p>
			<input type="hidden" name="enabled" value="off" />
			<Button type="submit">Turn selling off</Button>
		{:else}
			<p>
				Selling is off. Galleries show photos to view and, where you allow it, download for free.
			</p>
			<input type="hidden" name="enabled" value="on" />
			<Button type="submit" variant="primary">Turn selling on</Button>
		{/if}
	</form>

	{#if !s.sellingEnabled}
		<!-- Nothing else about selling while it is off. -->
	{:else if s.block}
		<Notice kind="info"><p>{SELLING_BLOCK_MESSAGES[s.block]}</p></Notice>
	{:else}
		<Notice kind="ok"><p>You're ready to sell.</p></Notice>
	{/if}

	{#if s.sellingEnabled}
		<form method="POST" action="?/save" use:enhance class="stack" aria-labelledby="how-heading">
			<h2 id="how-heading">How clients pay</h2>
			{#if form && 'saved' in form}<Notice kind="ok"><p>Saved.</p></Notice>{/if}
			{#if form?.form === 'save' && 'error' in form}
				<Notice kind="error"><p>{form.error}</p></Notice>
			{/if}
			<fieldset>
				<legend class="visually-hidden">How clients pay</legend>
				<label class="choice">
					<input type="radio" name="onlinePayment" value="on" bind:group={online} />
					<span>
						<strong>Online, by card through Stripe</strong>
						<span class="muted">
							Orders are paid as they are placed, and downloads unlock at once.
						</span>
					</span>
				</label>
				<label class="choice">
					<input type="radio" name="onlinePayment" value="off" bind:group={online} />
					<span>
						<strong>My own way</strong>
						<span class="muted">
							Bank transfer, cash or anything else. You mark each order paid, and downloads unlock
							then.
						</span>
					</span>
				</label>
			</fieldset>
			<label class="field">
				<span>
					Payment instructions{online === 'on' ? ' (used if you turn online payment off)' : ''}
				</span>
				<span class="muted">Shown to clients after they order. Plain text.</span>
				<textarea name="paymentInstructions" rows="5" maxlength="2000"
					>{s.paymentInstructions}</textarea
				>
			</label>
			<fieldset class="prices">
				<legend>Download prices for new paid albums</legend>
				<p class="muted">Each album can change them. From 30p.</p>
				<div class="row">
					<label class="field">
						<span>Per photo (£)</span>
						<input
							name="defaultPhotoPrice"
							inputmode="decimal"
							autocomplete="off"
							value={penceToPounds(s.defaultPhotoPricePence)}
						/>
					</label>
					<label class="field">
						<span>Whole album (£, optional)</span>
						<input
							name="defaultAlbumPrice"
							inputmode="decimal"
							autocomplete="off"
							value={penceToPounds(s.defaultAlbumPricePence)}
						/>
					</label>
				</div>
			</fieldset>
			<Button type="submit" variant="primary">Save</Button>
		</form>

		{#if s.connectAvailable && (online === 'on' || s.account)}
			<section class="stack" aria-labelledby="stripe-heading">
				<h2 id="stripe-heading">Stripe account</h2>
				{#if form?.form === 'connect' && 'error' in form}
					<Notice kind="error"><p>{form.error}</p></Notice>
				{/if}
				{#if form && 'disconnected' in form}
					<Notice kind="ok">
						<p>Disconnected. Your Stripe account and its money are still yours.</p>
					</Notice>
				{/if}
				{#if !s.account}
					<p>
						Payments go straight to your own Stripe account. Stripe charges you its card fees
						directly, and handles refunds and disputes with you. Setting up takes about ten minutes
						on Stripe's pages.
					</p>
					<form method="POST" action="?/connect">
						<Button type="submit" variant="primary">Connect Stripe</Button>
					</form>
				{:else}
					<p role="status">{STATUS[s.account.status]}</p>
					{#if data.backFromStripe && s.account.status !== 'active'}
						<p class="muted">
							If you've just finished, Stripe may still be checking. This page updates when it tells
							us.
						</p>
					{/if}
					{#if s.account.status !== 'active' || s.account.detailsDue}
						<form method="POST" action="?/connect">
							<Button type="submit" variant="primary">
								{s.account.status === 'details_needed'
									? 'Continue on Stripe'
									: 'Update details on Stripe'}
							</Button>
						</form>
					{/if}
					<p>
						<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- Stripe's own Dashboard -->
						<a class="link" href="https://dashboard.stripe.com" rel="noopener" target="_blank">
							Open your Stripe Dashboard<span class="visually-hidden"> (opens in a new tab)</span>
						</a>
					</p>
					{#if confirmingDisconnect}
						<div class="confirm">
							<p>
								Clients won't be able to pay online until you connect again. Your Stripe account,
								its money and its history stay yours.
							</p>
							<form method="POST" action="?/disconnect" use:enhance class="row">
								<Button type="submit" variant="danger">Disconnect</Button>
								<Button
									type="button"
									variant="quiet"
									onclick={() => (confirmingDisconnect = false)}
								>
									Cancel
								</Button>
							</form>
						</div>
					{:else}
						<Button type="button" variant="quiet" onclick={() => (confirmingDisconnect = true)}>
							Disconnect Stripe…
						</Button>
					{/if}
				{/if}
			</section>
		{/if}
	{/if}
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
	.switch {
		display: grid;
		gap: 12px;
		justify-items: start;
		padding: 16px;
		border: 1px solid var(--line);
		border-radius: 12px;
	}
	.switch > :global(*) {
		margin: 0;
	}
	.stack {
		margin-top: 24px;
		display: grid;
		gap: 16px;
		justify-items: start;
	}
	.stack > :global(*) {
		margin: 0;
	}
	h2 {
		margin: 0;
	}
	fieldset {
		margin: 0;
		padding: 0;
		border: 0;
		display: grid;
		gap: 8px;
		width: 100%;
	}
	.choice {
		display: flex;
		gap: 12px;
		align-items: flex-start;
		padding: 14px 16px;
		border: 1px solid var(--line);
		border-radius: 12px;
		cursor: pointer;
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
	.field {
		display: grid;
		gap: 4px;
		width: 100%;
	}
	.prices legend {
		padding: 0;
		font-weight: 600;
	}
	.prices p {
		margin: 0;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 12px 16px;
	}
	.row .field {
		flex: 1 1 200px;
		width: auto;
	}
	input:not([type]) {
		box-sizing: border-box;
		min-height: 48px;
		padding: 0 12px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
	}
	textarea {
		padding: 12px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
		resize: vertical;
	}
	.link {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.confirm {
		display: grid;
		gap: 12px;
		padding: 16px;
		border: 1px solid var(--line);
		border-radius: 12px;
	}
	.confirm p {
		margin: 0;
	}
	.row {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
</style>

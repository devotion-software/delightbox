<script lang="ts">
	import { enhance } from '$app/forms';
	import { resolve } from '$app/paths';
	import { invalidateAll } from '$app/navigation';
	import { authClient, passkeysSupported } from '#lib/auth-client.ts';
	import Button from '#lib/components/admin/Button.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import { deviceName } from '#lib/device-name.ts';
	import { onMount } from 'svelte';
	import type { PageProps } from './$types';

	let { data, form }: PageProps = $props();

	let canAdd = $state(false);
	let adding = $state(false);
	let addError = $state<string | null>(null);
	let renaming = $state<string | null>(null);

	onMount(() => (canAdd = passkeysSupported()));

	const date = (d: Date | string) =>
		new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

	async function addPasskey() {
		adding = true;
		addError = null;
		const result = await authClient().passkey.addPasskey({
			name: deviceName(navigator.userAgent)
		});
		adding = false;
		if (result?.error) {
			addError = 'The passkey was not saved. Please try again.';
			return;
		}
		await invalidateAll();
	}
</script>

<svelte:head><title>Security · {data.appName}</title></svelte:head>

<div class="page">
	<h1>Security</h1>

	<section aria-labelledby="passkeys-heading">
		<h2 id="passkeys-heading">Passkeys</h2>
		<p class="muted">
			Sign in with your fingerprint, face or screen lock. You can always sign in with an emailed
			code as well.
		</p>

		{#if form?.passkeyNotice}<Notice kind="ok"><p>{form.passkeyNotice}</p></Notice>{/if}
		{#if form?.passkeyError}<Notice kind="error"><p>{form.passkeyError}</p></Notice>{/if}
		{#if addError}<Notice kind="error"><p>{addError}</p></Notice>{/if}

		{#if data.passkeys.length}
			<ul class="list">
				{#each data.passkeys as key (key.id)}
					<li>
						{#if renaming === key.id}
							<form
								method="POST"
								action="?/renamePasskey"
								class="rename"
								use:enhance={() =>
									async ({ update }) => {
										await update();
										renaming = null;
									}}
							>
								<input type="hidden" name="id" value={key.id} />
								<label class="visually-hidden" for="name-{key.id}">Passkey name</label>
								<!-- svelte-ignore a11y_autofocus -->
								<input id="name-{key.id}" name="name" value={key.name} maxlength="100" autofocus />
								<Button type="submit" variant="primary">Save</Button>
								<Button variant="quiet" onclick={() => (renaming = null)}>Cancel</Button>
							</form>
						{:else}
							<div>
								<strong>{key.name}</strong>
								<span class="muted">
									Added {date(key.createdAt)}{key.synced ? ' · Synced' : ''}
								</span>
							</div>
							<div class="row-actions">
								<Button variant="quiet" onclick={() => (renaming = key.id)}>
									Rename<span class="visually-hidden"> {key.name}</span>
								</Button>
								<form method="POST" action="?/deletePasskey" use:enhance>
									<input type="hidden" name="id" value={key.id} />
									<Button type="submit" variant="quiet">
										<span class="danger">Remove</span><span class="visually-hidden">
											{key.name}
										</span>
									</Button>
								</form>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		{:else}
			<p class="empty">No passkeys yet.</p>
		{/if}

		{#if canAdd}
			<Button variant="primary" onclick={addPasskey} busy={adding}>Add a passkey</Button>
		{/if}
	</section>

	<section aria-labelledby="devices-heading">
		<h2 id="devices-heading">Signed-in devices</h2>

		{#if form?.deviceNotice}<Notice kind="ok"><p>{form.deviceNotice}</p></Notice>{/if}

		<ul class="list">
			{#each data.devices as device (device.id)}
				<li>
					<div>
						<strong>{device.name}</strong>
						<span class="muted">
							{device.current ? 'This device' : `Last active ${date(device.lastActiveAt)}`}
							· Signed in {date(device.signedInAt)}
						</span>
					</div>
					{#if !device.current}
						<form method="POST" action="?/signOutDevice" use:enhance>
							<input type="hidden" name="id" value={device.id} />
							<Button type="submit" variant="quiet">
								Sign out<span class="visually-hidden"> {device.name}</span>
							</Button>
						</form>
					{/if}
				</li>
			{/each}
		</ul>

		{#if data.devices.length > 1}
			<form method="POST" action="?/signOutOthers" use:enhance>
				<Button type="submit">Sign out of all other devices</Button>
			</form>
		{/if}
	</section>

	<section aria-labelledby="delete-heading">
		<h2 id="delete-heading">Delete your account</h2>
		<p class="muted">Remove your account, albums and galleries for good.</p>
		<a class="danger-link" href={resolve('/(app)/account/delete')}>Delete account…</a>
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
	.list {
		width: 100%;
		margin: 0;
		padding: 0;
		list-style: none;
		border: 1px solid var(--line);
		border-radius: 12px;
	}
	.list li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 16px;
		padding: 14px 16px;
	}
	.list li + li {
		border-top: 1px solid var(--line);
	}
	.list strong {
		display: block;
	}
	.list .muted {
		font-size: 14px;
	}
	.row-actions {
		display: flex;
	}
	.danger {
		color: var(--danger);
	}
	.empty {
		color: var(--muted);
	}
	.rename {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		width: 100%;
	}
	.rename input[name='name'] {
		flex: 1;
		min-width: 180px;
		min-height: 44px;
		padding: 0 12px;
		border: 1px solid var(--line);
		border-radius: 12px;
		background: var(--bg);
		color: var(--fg);
		font: inherit;
		font-size: 16px;
	}
	.danger-link {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		color: var(--danger);
	}
</style>

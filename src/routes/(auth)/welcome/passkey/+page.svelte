<script lang="ts">
	import { onMount } from 'svelte';
	import { enhance } from '$app/forms';
	import { goto } from '$app/navigation';
	import { authClient, passkeysSupported } from '#lib/auth-client.ts';
	import Button from '#lib/components/admin/Button.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import { deviceName } from '#lib/device-name.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	let busy = $state(false);
	let error = $state<string | null>(null);

	onMount(() => {
		// Nothing to offer on a browser without passkeys.
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- checked by safeNext()
		if (!passkeysSupported()) void goto(data.next, { replaceState: true });
	});

	async function add() {
		busy = true;
		error = null;
		const result = await authClient().passkey.addPasskey({
			name: deviceName(navigator.userAgent)
		});
		busy = false;
		if (result?.error) {
			error = 'The passkey was not saved. You can try again, or add one later in Security.';
			return;
		}
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- checked by safeNext()
		await goto(data.next);
	}
</script>

<svelte:head><title>Add a passkey</title></svelte:head>

<div class="stack">
	<h1>Sign in faster next time</h1>
	<p class="muted">
		Save a passkey on this device and sign in with your fingerprint, face or screen lock instead of
		waiting for an email.
	</p>

	{#if error}<Notice kind="error"><p>{error}</p></Notice>{/if}

	<Button variant="primary" wide onclick={add} {busy}>Add a passkey</Button>
	<form method="POST" action="?/notNow&next={encodeURIComponent(data.next)}" use:enhance>
		<Button type="submit" wide disabled={busy}>Not now</Button>
	</form>
</div>

<script lang="ts">
	import { onMount } from 'svelte';
	import { authClient, failure, type AuthFailure } from '#lib/auth-client.ts';
	import { authErrorMessage, waitText } from '#lib/auth-messages.ts';
	import Button from './Button.svelte';
	import Field from './Field.svelte';
	import Notice from './Notice.svelte';

	// Step 2 of signing in or up: type the emailed code. Shared by /signin and /signup.
	type Props = {
		email: string;
		heading: string;
		/** Asks for another code; returns the failure, or null if it was sent. */
		resend: () => Promise<AuthFailure | null>;
		onSignedIn: () => void | Promise<void>;
		/** Called for a failure the page handles itself (e.g. an expired invite). */
		onFailure?: (f: AuthFailure) => boolean;
		onBack: () => void;
		/**
		 * Signing up: a code is always sent (to a new address, or to one that already has an
		 * account), so say so plainly. Signing in keeps the wording that reveals nothing.
		 */
		signingUp?: boolean;
	};
	let {
		email,
		heading,
		resend,
		onSignedIn,
		onFailure,
		onBack,
		signingUp = false
	}: Props = $props();

	const RESEND_SECONDS = 60;
	let code = $state('');
	let busy = $state(false);
	let error = $state<string | null>(null);
	let notice = $state<string | null>(null);
	let wait = $state(RESEND_SECONDS);
	let input = $state<HTMLInputElement>();

	onMount(() => {
		input?.focus();
		const timer = setInterval(() => (wait = Math.max(0, wait - 1)), 1000);
		return () => clearInterval(timer);
	});

	async function submit(event?: SubmitEvent) {
		event?.preventDefault();
		if (busy) return;
		const otp = code.replace(/\D/g, '');
		if (otp.length !== 6) {
			error = 'Enter the 6-digit code from the email.';
			return;
		}
		busy = true;
		error = null;
		notice = null;
		const f = failure();
		const result = await authClient().signIn.emailOtp({ email, otp, fetchOptions: f.options });
		if (result.data) {
			await onSignedIn();
			return;
		}
		busy = false;
		const reason = f.value ?? { status: 0 };
		if (onFailure?.(reason)) return;
		error = authErrorMessage(reason);
		code = '';
		input?.focus();
	}

	async function again() {
		busy = true;
		error = null;
		const f = await resend();
		busy = false;
		if (f) {
			error = authErrorMessage(f);
			if (f.retryAfter) wait = Math.min(f.retryAfter, 3600);
			return;
		}
		notice = 'We sent a new code. Codes from earlier emails no longer work.';
		code = '';
		wait = RESEND_SECONDS;
		input?.focus();
	}

	// Phones paste or autofill all six digits at once: sign in straight away.
	$effect(() => {
		if (code.replace(/\D/g, '').length === 6 && !busy && !error) void submit();
	});
</script>

<form class="stack" onsubmit={submit} novalidate>
	<h1>{heading}</h1>
	<p class="muted">
		{#if signingUp}
			We've sent a 6-digit code to <strong>{email}</strong>. It works for 10 minutes.
		{:else}
			If there's an account for <strong>{email}</strong>, we've sent a 6-digit code. It works for 10
			minutes.
		{/if}
	</p>

	{#if notice}<Notice kind="ok"><p>{notice}</p></Notice>{/if}

	<Field
		label="Code"
		bind:value={code}
		bind:input
		code
		inputmode="numeric"
		autocomplete="one-time-code"
		maxlength={7}
		{error}
		oninput={() => (error = null)}
	/>

	<Button type="submit" variant="primary" wide {busy}>Continue</Button>

	<p class="actions">
		<Button variant="quiet" onclick={again} disabled={wait > 0 || busy}>
			{wait > 0 ? `Send a new code in ${waitText(wait)}` : 'Send a new code'}
		</Button>
		<Button variant="quiet" onclick={onBack}>Use a different email</Button>
	</p>
</form>

<style>
	.actions {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 4px;
		margin: 0;
	}
</style>

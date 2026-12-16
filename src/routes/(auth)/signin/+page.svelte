<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { authClient, canAutofillPasskeys, failure, passkeysSupported } from '#lib/auth-client.ts';
	import { authErrorMessage } from '#lib/auth-messages.ts';
	import Button from '#lib/components/admin/Button.svelte';
	import CodeStep from '#lib/components/admin/CodeStep.svelte';
	import Field from '#lib/components/admin/Field.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let step = $state<'email' | 'code'>('email');
	let email = $state('');
	let busy = $state(false);
	let error = $state<string | null>(null);
	let canUsePasskey = $state(false);

	function signedIn(viaPasskey: boolean) {
		const target = viaPasskey
			? data.next
			: resolve(`welcome/passkey?next=${encodeURIComponent(data.next)}`);
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- data.next is checked by safeNext()
		return goto(target, { invalidateAll: true });
	}

	onMount(() => {
		canUsePasskey = passkeysSupported();
		// Offer saved passkeys in the email field's autofill. Waits in the background until the
		// person picks one; asking for a code instead simply leaves it unused.
		void (async () => {
			if (!(await canAutofillPasskeys())) return;
			const result = await authClient().signIn.passkey({ autoFill: true });
			if (result.data) await signedIn(true);
		})();
	});

	async function sendCode() {
		const f = failure();
		const result = await authClient().emailOtp.sendVerificationOtp({
			email: email.trim(),
			type: 'sign-in',
			fetchOptions: f.options
		});
		return result.error ? (f.value ?? { status: 0 }) : null;
	}

	async function submitEmail(event: SubmitEvent) {
		event.preventDefault();
		if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
			error = 'Enter your email address, like name@example.com.';
			return;
		}
		busy = true;
		error = null;
		const f = await sendCode();
		busy = false;
		if (f) {
			error = authErrorMessage(f);
			return;
		}
		step = 'code';
	}

	async function usePasskey() {
		busy = true;
		error = null;
		const result = await authClient().signIn.passkey();
		busy = false;
		if (result.data) {
			await signedIn(true);
			return;
		}
		const code = result.error && 'code' in result.error ? result.error.code : '';
		error =
			code === 'AUTH_CANCELLED' || code === 'ERROR_CEREMONY_ABORTED'
				? 'Passkey sign-in was cancelled. Try again, or use an emailed code.'
				: "That passkey didn't work. Try again, or use an emailed code.";
	}
</script>

<svelte:head><title>Sign in · {data.appName}</title></svelte:head>

{#if step === 'email'}
	<form class="stack" onsubmit={submitEmail} novalidate>
		{#if data.deleted}
			<Notice kind="ok">
				<p>Your account has been deleted. We've emailed you to confirm.</p>
			</Notice>
		{/if}
		<h1>Sign in</h1>
		<p class="muted">We'll email you a code. No password needed.</p>

		{#if error}<Notice kind="error"><p>{error}</p></Notice>{/if}

		<Field
			label="Email"
			type="email"
			name="email"
			bind:value={email}
			autocomplete="username webauthn"
			autocapitalize="off"
			spellcheck={false}
			required
		/>
		<Button type="submit" variant="primary" wide {busy}>Email me a code</Button>

		{#if canUsePasskey}
			<div class="or" aria-hidden="true"><span>or</span></div>
			<Button wide onclick={usePasskey} disabled={busy}>Sign in with a passkey</Button>
		{/if}

		<p class="muted footer">Have an invite? <a href={resolve('signup')}>Create an account</a></p>
	</form>
{:else}
	<CodeStep
		{email}
		heading="Check your email"
		resend={sendCode}
		onSignedIn={() => signedIn(false)}
		onBack={() => {
			step = 'email';
			error = null;
		}}
	/>
{/if}

<style>
	.or {
		display: flex;
		align-items: center;
		gap: 12px;
		color: var(--muted);
		font-size: 14px;
	}
	.or::before,
	.or::after {
		content: '';
		flex: 1;
		border-top: 1px solid var(--line);
	}
	.footer {
		margin-top: 32px;
	}
</style>

<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto } from '$app/navigation';
	import type { AuthFailure } from '#lib/auth-client.ts';
	import { authErrorMessage } from '#lib/auth-messages.ts';
	import Button from '#lib/components/admin/Button.svelte';
	import CodeStep from '#lib/components/admin/CodeStep.svelte';
	import Field from '#lib/components/admin/Field.svelte';
	import Notice from '#lib/components/admin/Notice.svelte';
	import { LEGAL_PUBLISHED } from '#lib/legal.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	let step = $state<'details' | 'code'>('details');
	let inviteCode = $state('');
	let businessName = $state('');
	let email = $state('');
	let busy = $state(false);
	let error = $state<string | null>(null);
	let fieldErrors = $state<Record<string, string>>({});

	function check() {
		const errors: Record<string, string> = {};
		if (!inviteCode.trim()) errors.inviteCode = 'Enter the invite code you were sent.';
		if (!businessName.trim()) errors.businessName = 'Enter your business name.';
		else if (businessName.trim().length > 120) errors.businessName = 'Use 120 characters or fewer.';
		if (!/^\S+@\S+\.\S+$/.test(email.trim()))
			errors.email = 'Enter your email address, like name@example.com.';
		fieldErrors = errors;
		return Object.keys(errors).length === 0;
	}

	/** POST /api/v1/signup: checks the invite and emails a code. */
	async function start(): Promise<AuthFailure | null> {
		const res = await fetch('/api/v1/signup', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ email: email.trim(), inviteCode, businessName })
		}).catch(() => null);
		if (!res) return { status: 0 };
		if (res.ok) return null;
		const body = (await res.json().catch(() => ({}))) as { error?: string };
		return {
			status: res.status,
			code: body.error,
			retryAfter: Number(res.headers.get('retry-after')) || undefined
		};
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!check()) return;
		busy = true;
		error = null;
		const f = await start();
		busy = false;
		if (!f) {
			step = 'code';
			return;
		}
		if (f.code === 'invalid_invite') {
			fieldErrors = { inviteCode: "That invite code isn't valid, or it has already been used." };
		} else if (f.code === 'invalid_input') {
			error = 'Please check the details and try again.';
		} else {
			error = authErrorMessage(f);
		}
	}

	// Resending repeats the sign-up request, which also keeps the invite claim alive.
	const resend = start;

	function expired(f: AuthFailure) {
		if (f.code !== 'INVITE_REQUIRED') return false;
		step = 'details';
		error = authErrorMessage(f);
		return true;
	}
</script>

<svelte:head><title>Create an account · {data.appName}</title></svelte:head>

{#if step === 'details'}
	<form class="stack" onsubmit={submit} novalidate>
		<h1>Create an account</h1>
		<p class="muted">{data.appName} is invite only for now.</p>

		{#if error}<Notice kind="error"><p>{error}</p></Notice>{/if}

		<Field
			label="Invite code"
			name="inviteCode"
			bind:value={inviteCode}
			autocomplete="off"
			autocapitalize="characters"
			spellcheck={false}
			placeholder="XXXX-XXXX-XXXX"
			error={fieldErrors.inviteCode}
			required
		/>
		<Field
			label="Business name"
			name="businessName"
			hint="Shown to your clients. You can change it later."
			bind:value={businessName}
			autocomplete="organization"
			maxlength={120}
			error={fieldErrors.businessName}
			required
		/>
		<Field
			label="Email"
			type="email"
			name="email"
			bind:value={email}
			autocomplete="email"
			autocapitalize="off"
			spellcheck={false}
			error={fieldErrors.email}
			required
		/>
		{#if LEGAL_PUBLISHED}
			<p class="muted">
				By creating an account you agree to the <a href={resolve('/(legal)/terms')}>terms</a>. The
				<a href={resolve('/(legal)/privacy')}>privacy notice</a> says how we use your data.
			</p>
		{/if}
		<Button type="submit" variant="primary" wide {busy}>Email me a code</Button>

		<p class="muted footer">Already have an account? <a href={resolve('signin')}>Sign in</a></p>
	</form>
{:else}
	<CodeStep
		{email}
		heading="Check your email"
		signingUp
		{resend}
		onFailure={expired}
		onSignedIn={() => goto(resolve('welcome/passkey?next=%2Fdashboard'), { invalidateAll: true })}
		onBack={() => {
			step = 'details';
			error = null;
		}}
	/>
{/if}

<style>
	.footer {
		margin-top: 32px;
	}
</style>

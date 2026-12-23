<script lang="ts">
	import { resolve } from '$app/paths';
	import { detail } from '#lib/legal.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const contact = detail('contactEmail', 'contact email');
</script>

<svelte:head><title>Privacy · {data.appName}</title></svelte:head>

<h1>Privacy</h1>
<p>
	{data.appName} is run by {detail('operator', 'legal name of the business')}, {detail(
		'address',
		'postal address and company number'
	)}. We are registered with the Information Commissioner's Office, number {detail(
		'icoNumber',
		'registration number'
	)}. Write to {contact} about anything on this page.
</p>

<h2>If you are looking at a gallery</h2>
<p>
	Your photographer decides what is in a gallery, who may open it and how long it stays. They are
	the controller of that data and we look after it for them. To have a photo removed, or to see or
	delete what is held about you, ask your photographer first. If that doesn't work, use “Report this
	gallery” at the bottom of the gallery, or write to us.
</p>
<p>For a gallery, we hold:</p>
<ul>
	<li>the photos and other files your photographer uploads;</li>
	<li>your email address, if they invite you by email or send you the gallery;</li>
	<li>the photos you mark as favourites, with the name you give or your invited email;</li>
	<li>
		if you order, your name, email, what you bought and, for prints, your postal address. If you pay
		by card you do it on Stripe's page, and we never see your card number.
	</li>
</ul>

<h2>If you are a photographer</h2>
<p>We are the controller of the data about your account:</p>
<ul>
	<li>your email address, business name, passkeys (the public part only) and settings;</li>
	<li>
		each device you are signed in on, with its IP address and browser name, so that you can spot one
		that isn't yours;
	</li>
	<li>how much you store each day, your bills and your payment status. Stripe holds your card.</li>
</ul>
<p>
	We use it to provide the service you signed up for, to bill you, to keep accounts secure and to
	meet our legal duties, such as keeping tax records. We don't send marketing without asking, sell
	data, or make automated decisions about you.
</p>

<h2>Keeping the service safe</h2>
<p>
	We count sign-in attempts, PIN guesses and similar requests to stop abuse. Those counts hold a
	scrambled form of the IP address or email, not the address itself. This is in our legitimate
	interest, and yours.
</p>

<h2>Who else handles data</h2>
<table>
	<thead><tr><th scope="col">Company</th><th scope="col">What for</th></tr></thead>
	<tbody>
		<tr>
			<td>Cloudflare</td>
			<td>
				Stores photos and backups, and carries traffic to the site. Photos are kept in {detail(
					'photoStorage',
					'location of the photo storage'
				)}.
			</td>
		</tr>
		<tr>
			<td>{detail('hosting', 'hosting company and country')}</td>
			<td>Runs the server and database.</td>
		</tr>
		<tr><td>Resend</td><td>Sends our emails.</td></tr>
		<tr>
			<td>Stripe</td>
			<td>Takes photographers' payments to us and clients' payments to photographers.</td>
		</tr>
		<tr>
			<td>Sentry</td>
			<td>
				Tells us about faults. It gets an account number and the error, with email addresses,
				gallery links and codes removed.
			</td>
		</tr>
	</tbody>
</table>
<p>
	Some of these companies handle data outside the UK. Where they do, it is protected by a UK
	adequacy decision or by approved contract terms. [To be confirmed for each company.]
</p>

<h2>How long we keep it</h2>
<ul>
	<li>
		Photos and album details: until the photographer deletes them, then 30 days in case they change
		their mind.
	</li>
	<li>Backups: up to 30 days after that.</li>
	<li>Copies of emails we have sent: 90 days. Sign-in codes are wiped after a few minutes.</li>
	<li>Orders: as long as the photographer keeps their account.</li>
	<li>
		A photographer's account: until they delete it. Stripe keeps past invoices, which tax law
		requires us to hold for [6 years: accountant to confirm].
	</li>
</ul>

<h2>Cookies</h2>
<p>
	We use only cookies the site needs, so there is no cookie banner. We have no advertising or
	analytics cookies.
</p>
<ul>
	<li>
		Photographers: one keeps you signed in for up to 30 days, one remembers the light or dark theme
		and one remembers that you declined a passkey.
	</li>
	<li>
		Clients: one keeps a gallery unlocked for up to 30 days, and one links you to your favourites.
	</li>
	<li>Your basket and order links are kept in your own browser's storage.</li>
</ul>

<h2>Your rights</h2>
<p>
	You can ask for a copy of your data, or for it to be corrected, deleted, limited or moved, and you
	can object to how we use it. Photographers can do most of this themselves on their Account pages,
	where they can also export everything. We answer within one month.
</p>
<p>
	If you are unhappy with our answer you can complain to the
	<a href="https://ico.org.uk/make-a-complaint/">Information Commissioner's Office</a>. Our
	<a href={resolve('/(legal)/acceptable-use')}>acceptable-use rules</a> explain how to report a gallery.
</p>

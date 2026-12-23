<script lang="ts">
	import { resolve } from '$app/paths';
	import { detail } from '#lib/legal.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const contact = detail('contactEmail', 'contact email');
</script>

<svelte:head><title>Acceptable use · {data.appName}</title></svelte:head>

<h1>Acceptable use</h1>
<p>
	These rules apply to everyone who uses {data.appName}, and are part of the
	<a href={resolve('/(legal)/terms')}>terms</a> photographers agree to.
</p>

<h2>What you must not upload or share</h2>
<ul>
	<li>
		Any sexual image of a child, or anything that exploits a child. We remove it, close the account
		and report it to the police and the Internet Watch Foundation.
	</li>
	<li>Intimate images of anyone who has not agreed to their being taken and shared.</li>
	<li>Photos you have no right to use, including other photographers' work.</li>
	<li>Anything that threatens, harasses, promotes hatred or violence, or breaks the law.</li>
	<li>Malware, or files meant to harm someone's device.</li>
</ul>

<h2>Photos of children</h2>
<p>
	Get permission from a parent or guardian before sharing photos of a child. Put them behind a PIN,
	a password or named emails rather than an open link, and remove them if the family asks.
</p>

<h2>How you must not use the service</h2>
<ul>
	<li>Don't guess PINs, passwords or links, or try to reach photos you weren't given.</li>
	<li>Don't try to get around watermarks, payment or limits.</li>
	<li>Don't use gallery emails to send marketing or spam.</li>
	<li>Don't take payment through a gallery for anything other than your photos and prints.</li>
	<li>Don't put the service under a load that harms it for others.</li>
</ul>

<h2>Report a gallery</h2>
<p>
	Choose “Report this gallery” at the bottom of any gallery and tell us what is wrong, or write to
	{contact} with the gallery's link. You don't need an account. If someone is in danger, call 999 first.
</p>
<p>
	We read every report. If a gallery breaks these rules we can take it offline, remove its photos or
	suspend the account. We tell the photographer unless the law or someone's safety means we
	shouldn't, and they can ask us to look again.
</p>

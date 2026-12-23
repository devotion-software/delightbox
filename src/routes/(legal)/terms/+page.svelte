<script lang="ts">
	import { resolve } from '$app/paths';
	import { detail } from '#lib/legal.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const contact = detail('contactEmail', 'contact email');
</script>

<svelte:head><title>Terms · {data.appName}</title></svelte:head>

<h1>Terms</h1>
<p>
	These terms are between you, a photographer with an account, and {detail(
		'operator',
		'legal name of the business'
	)} of {detail('address', 'postal address and company number')}, which runs {data.appName} (“we”). You
	use {data.appName} for your business. If you are a client looking at a gallery, your agreement about
	the photos is with your photographer, not with us.
</p>

<h2>Your account</h2>
<ul>
	<li>You must be at least 18 and give us an email address you can read.</li>
	<li>
		Keep your email and passkeys safe. You are responsible for what is done from your account.
	</li>
	<li>
		An API key can read all your albums. Keep it on your own server, and delete it if it leaks.
	</li>
</ul>

<h2>Your photos</h2>
<p>
	Your photos stay yours. You let us store, copy, resize and show them only as needed to run your
	galleries, make backups and do what you ask, such as adding a watermark. We don't sell them,
	advertise with them or use them to train software.
</p>
<p>
	You confirm that you have the right to upload each file and to share it with the people you give
	access to, including any permission you need from the people in it or, for a child, their parent
	or guardian. You must also follow our <a href={resolve('/(legal)/acceptable-use')}>
		acceptable-use rules
	</a>.
</p>

<h2>What it costs</h2>
<ul>
	<li>The first 1 GB of original files is free.</li>
	<li>
		Above that it is 5p for each extra GB a month, with a minimum of £1 in any month you go over.
	</li>
	<li>
		We measure your storage every day and bill the month's average, including fractions of a GB. 1
		GB is 1,000,000,000 bytes. Albums in Recently deleted count until they are removed for good.
	</li>
	<li>We charge your card after each month ends. We take no commission on your sales.</li>
	<li>[VAT: to be completed with the accountant's answer]</li>
	<li>
		If a payment fails we email you and you can't add photos until it is paid. We will give you at
		least 30 days' notice by email before any price rise.
	</li>
</ul>

<h2>Selling to your clients</h2>
<p>
	When a client buys downloads or prints, they buy from you. You set the prices and you are the
	seller, including for consumer law and any tax. Payments go to your own Stripe account under
	Stripe's terms, or are made to you directly.
</p>
<p>
	You are responsible for the quality of prints, for posting them, for reprints and refunds, and for
	answering your clients. Tell them your own terms before they order.
</p>

<h2>Personal data</h2>
<p>
	Your galleries hold personal data about your clients and the people in your photos. You decide why
	and how it is used, so under UK data protection law you are the controller and we are your
	processor. For that data we will:
</p>
<ul>
	<li>use it only to provide {data.appName} and on your instructions, which these terms record;</li>
	<li>keep it secure and make sure anyone we let handle it keeps it confidential;</li>
	<li>
		use the other companies listed in our <a href={resolve('/(legal)/privacy')}>privacy notice</a>,
		on terms that protect it equally, and tell you before adding one so that you can object;
	</li>
	<li>help you answer requests from people about their data, and meet your own duties;</li>
	<li>
		tell you without undue delay if we learn of a breach affecting it, with what you need to tell
		the regulator and the people affected;
	</li>
	<li>delete it when you do, or when your account closes, as described below;</li>
	<li>give you what you need to check that we do these things.</li>
</ul>
<p>
	This lasts as long as you have an account. The data is photos and files, names, email and postal
	addresses, favourites and orders. It is about your clients, their guests and other people in your
	photos, who may include children.
</p>

<h2>Leaving</h2>
<p>
	You can export everything and delete your account whenever you like. Deleting it takes your
	galleries offline at once, and backups holding your photos are deleted within 30 days. You are
	billed for storage up to that day.
</p>
<p>
	We may suspend an account that breaks these terms, puts others at risk or has not paid. Unless the
	law or someone's safety stops us, we will tell you why and give you a fair chance to put it right.
	You can export your account while it is suspended. If we close {data.appName} we will give you at least
	90 days' notice to export your work.
</p>

<h2>If something goes wrong</h2>
<p>
	We take care of your files and back them up, but no service is free of faults. Keep your own copy
	of every original: {data.appName} is for delivering photos and is not your only backup.
</p>
<p>
	Nothing here limits our liability for death or injury caused by negligence, for fraud, or for
	anything else the law does not let us limit. Otherwise we are not liable for lost profits or
	business, and our total liability in any 12 months is limited to [amount, for the solicitor to
	advise].
</p>

<h2>Changes, law and contact</h2>
<p>
	We will email you at least 30 days before a change to these terms that matters. If you don't agree
	you can close your account before it starts. The law of England and Wales applies, and its courts
	deal with any dispute. Write to us at {contact}.
</p>

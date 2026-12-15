<script lang="ts">
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head><title>Albums · {data.appName}</title></svelte:head>

<h1>Albums</h1>
<p class="muted">Signed in as {data.email}. Albums arrive in the next step.</p>

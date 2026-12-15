<script lang="ts">
	import '#lib/styles/admin.css';
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	// The editor fills the screen: no admin header, its own "← Album" link instead.
	let { children }: LayoutProps = $props();
</script>

<div class="admin" data-theme={page.data.theme}>
	{@render children()}
</div>

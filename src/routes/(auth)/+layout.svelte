<script lang="ts">
	import '#lib/styles/admin.css';
	import AuthPanel from '#lib/components/admin/AuthPanel.svelte';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
</script>

<div class="admin" data-theme={data.theme} data-backdrop="peaks">
	<AuthPanel appName={data.appName}>
		{@render children()}
	</AuthPanel>
</div>

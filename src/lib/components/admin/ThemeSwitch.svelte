<script lang="ts">
	import { enhance } from '$app/forms';
	import { page } from '$app/state';

	// Two buttons; CSS shows the one that switches away from the theme on screen, so the label is
	// right before any JavaScript runs, even when the theme follows the system setting.
</script>

<form method="POST" action="/theme" use:enhance class="theme-switch">
	<input type="hidden" name="back" value={page.url.pathname + page.url.search} />
	<button type="submit" name="theme" value="dark" class="to-dark">Dark theme</button>
	<button type="submit" name="theme" value="light" class="to-light">Light theme</button>
</form>

<style>
	button {
		min-height: 44px;
		padding: 0 18px;
		border: 1px solid var(--line);
		border-radius: 999px;
		background: none;
		color: var(--fg);
		font: inherit;
		cursor: pointer;
	}
	button:hover {
		background: var(--soft);
	}
	/* The .admin root carries data-theme="light|dark|system". */
	:global(.admin[data-theme='light']) .to-light,
	:global(.admin[data-theme='dark']) .to-dark {
		display: none;
	}
	:global(.admin[data-theme='system']) .to-light {
		display: none;
	}
	@media (prefers-color-scheme: dark) {
		:global(.admin[data-theme='system']) .to-light {
			display: inline-flex;
			align-items: center;
		}
		:global(.admin[data-theme='system']) .to-dark {
			display: none;
		}
	}
</style>

import { defineParams } from '@sveltejs/kit/params';

// Route parameter matchers (SvelteKit 3: one file, validated before a route is chosen).

export const params = defineParams({
	/** `{album-slug}-{8-character key}`, the last part of a gallery's address. */
	galleryAddress: (value: string) => (/^[a-z0-9-]+-[0-9a-z]{8}$/.test(value) ? value : undefined)
});

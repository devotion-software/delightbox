// Slugs for gallery addresses: /{photographer-slug}/{album-slug}-{key}.

/** Top-level paths the app uses or may use. A photographer slug must not shadow them. */
export const RESERVED_SLUGS = new Set([
	'about',
	'acceptable-use',
	'account',
	'admin',
	'albums',
	'api',
	'app',
	'assets',
	'auth',
	'billing',
	'blog',
	'brand', // public logos: /brand/{photographer}/{file}
	'dashboard',
	'docs',
	'download',
	'downloads',
	'favicon',
	'gallery',
	'help',
	'i', // private invite links: /i/{token}
	'invite',
	'legal',
	'login',
	'logout',
	'orders',
	'pricing',
	'privacy',
	'report',
	'robots',
	'settings',
	'signin',
	'signout',
	'signup',
	'static',
	'status',
	'support',
	'terms',
	'theme',
	'welcome',
	'www'
]);

/** Lowercase ASCII letters, digits and single dashes. Accents are dropped (é → e). */
export function slugify(text: string, maxLength: number, fallback: string): string {
	const slug = text
		.normalize('NFKD')
		.replace(/[̀-ͯ]/g, '')
		.toLowerCase()
		.replace(/&/g, ' and ')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, maxLength)
		.replace(/-+$/, '');
	return slug || fallback;
}

export const isReservedSlug = (slug: string) => RESERVED_SLUGS.has(slug);

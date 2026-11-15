import adapter from '@sveltejs/adapter-cloudflare';
import { sveltekit } from '@sveltejs/kit/vite';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

// SvelteKit 3 no longer reads svelte.config.js; kit options go to the plugin.
export default defineConfig({
	plugins: [
		tailwindcss(),
		paraglideVitePlugin({
			project: './project.inlang',
			outdir: './src/lib/paraglide',
			emitTsDeclarations: true,
			// The URL decides the language. No Paraglide cookie: its path is fixed to `/`; the preference cookie
			// (dl_locale, Path=/disclens) is written by switchLocale() in src/lib/i18n.ts.
			strategy: ['url', 'baseLocale'],
			// pt has no prefix, en lives under /en; everything sits below the /disclens base path.
			urlPatterns: [
				{
					pattern: '/disclens/:path(.*)?',
					localized: [
						['en', '/disclens/en/:path(.*)?'],
						['pt', '/disclens/:path(.*)?']
					]
				}
			]
		}),
		sveltekit({
			adapter: adapter(),
			paths: { base: '/disclens', relative: false },
			// Registered by hand in the root layout (production builds only), so dev never installs a stale worker.
			serviceWorker: { register: false }
		})
	]
});

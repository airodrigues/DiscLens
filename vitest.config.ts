import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import { defineConfig } from 'vitest/config';

// Unit tests run inside workerd with a real (local, in-memory) D1 binding.
// vitest.config.ts takes precedence over vite.config.ts, so the SvelteKit plugin is not loaded here.
export default defineConfig({
	// The root tsconfig extends $app/tsconfig, which only resolves with the SvelteKit plugin.
	tsconfig: './tests/unit/tsconfig.json',
	plugins: [
		paraglideVitePlugin({ project: './project.inlang', outdir: './src/lib/paraglide', strategy: ['baseLocale'] }),
		cloudflareTest({ wrangler: { configPath: './wrangler.jsonc' } })
	],
	test: {
		include: ['src/**/*.{test,spec}.ts', 'tests/unit/**/*.{test,spec}.ts']
	}
});

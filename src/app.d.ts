import type { User } from '#lib/types.js';

// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
	namespace App {
		interface Locals {
			user: User | null;
		}
	}
	// Bindings and vars from wrangler.jsonc / .dev.vars, read via `import { env } from 'cloudflare:workers'`.
	namespace Cloudflare {
		interface Env {
			DB: D1Database;
			DISCOGS_CONSUMER_KEY: string;
			DISCOGS_CONSUMER_SECRET: string;
			TOKEN_ENC_KEY: string;
			DISCOGS_MOCK?: string;
			DEV_USER_ID?: string;
			/** Cron Worker only: mock mode needs this too (the app Worker derives it from the request host). */
			ALLOW_MOCK?: string;
		}
	}
}

export {};

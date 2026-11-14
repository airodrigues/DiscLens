// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
	namespace App {
		interface Platform {
			env: {
				DB: D1Database;
				DISCOGS_CONSUMER_KEY: string;
				DISCOGS_CONSUMER_SECRET: string;
				TOKEN_ENC_KEY: string;
				DISCOGS_MOCK?: string;
				DEV_USER_ID?: string;
			};
			ctx: ExecutionContext;
		}
	}
}

export {};

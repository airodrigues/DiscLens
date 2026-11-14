declare module '*.sql?raw' {
	const sql: string;
	export default sql;
}

declare namespace Cloudflare {
	interface Env {
		DB: D1Database;
	}
}

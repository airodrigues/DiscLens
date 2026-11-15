// Runs the scheduled Worker locally against the real-login database (.wrangler/real, the one `npm run dev:real` uses)
// and fires it once a minute, like Cloudflare does in production. Fills pressing countries and wantlist prices.
// Usage: `npm run dev:real` in one terminal, `npm run cron:real` in another. Ctrl+C stops it.
// Secrets come from .dev.vars (same names as the app); nothing is printed. The path must be absolute: wrangler resolves
// --env-file from the config folder (workers/cron), and a missing key makes the tick treat the user as a dead token for 24 h.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const PORT = 8788;
const EVERY_MS = 60_000;

if (!existsSync('.dev.vars')) {
	console.error('Missing .dev.vars (DISCOGS_CONSUMER_KEY, DISCOGS_CONSUMER_SECRET, TOKEN_ENC_KEY).');
	process.exit(1);
}

const child = spawn(
	'npx',
	[
		'wrangler', 'dev',
		'--config', 'workers/cron/wrangler.jsonc',
		'--test-scheduled',
		'--port', String(PORT),
		'--persist-to', '.wrangler/real',
		'--env-file', JSON.stringify(resolve('.dev.vars'))
	],
	{ shell: true, stdio: ['ignore', 'inherit', 'inherit'] }
);

let ticks = 0;
async function tick() {
	try {
		const res = await fetch(`http://localhost:${PORT}/__scheduled?cron=*+*+*+*+*`);
		ticks++;
		console.log(`[cron:real] tick ${ticks} -> ${res.status} (${new Date().toLocaleTimeString()})`);
	} catch {
		console.log('[cron:real] worker not ready yet');
	}
}

const timer = setInterval(tick, EVERY_MS);
setTimeout(tick, 8_000);

function stop() {
	clearInterval(timer);
	if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
	else child.kill('SIGTERM');
	process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', (code) => {
	clearInterval(timer);
	process.exit(code ?? 0);
});

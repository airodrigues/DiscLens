// Runs the scheduled Worker locally against the real-login database (.wrangler/real, the one `npm run dev:real` uses)
// and fires it once a minute (the app only needs it for the cleanup now: countries and prices come from the browser worker).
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
const first = setTimeout(tick, 8_000);

let stopping = false;
function stop() {
	if (stopping) return;
	stopping = true;
	clearInterval(timer);
	clearTimeout(first);
	console.log('[cron:real] stopping…');
	if (process.platform === 'win32') {
		spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
		// Backstop: whatever still listens on the port (workerd can outlive its parent on Windows).
		spawnSync('powershell', ['-NoProfile', '-Command',
			`Get-NetTCPConnection -LocalPort ${PORT} -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }`]);
	} else child.kill('SIGTERM');
	process.exit(0);
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
// Read the keyboard directly so Ctrl+C, q or x always stop (on Windows the console signal can be swallowed by npm/wrangler).
if (process.stdin.isTTY) {
	process.stdin.setRawMode(true);
	process.stdin.resume();
	process.stdin.on('data', (buf) => {
		const k = buf.toString();
		if (k === '\u0003' || k === 'q' || k === 'x') stop();
	});
	console.log('[cron:real] running — press Ctrl+C, q or x to stop.');
}
child.on('exit', (code) => {
	clearInterval(timer);
	process.exit(code ?? 0);
});

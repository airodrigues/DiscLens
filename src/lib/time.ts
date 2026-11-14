import { m } from '#lib/paraglide/messages.js';

export function relativeTime(iso: string, now: number = Date.now()): string {
	const diff = Math.max(0, now - Date.parse(iso));
	const minutes = Math.floor(diff / 60_000);
	if (minutes < 1) return m.time_now();
	if (minutes < 60) return m.time_minutes({ count: minutes });
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return m.time_hours({ count: hours });
	return m.time_days({ count: Math.floor(hours / 24) });
}

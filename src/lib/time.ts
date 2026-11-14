import { m } from '#lib/paraglide/messages.js';
import { intlLocale } from '#lib/format.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTH = 30 * DAY;

/**
 * Human-readable age of an ISO timestamp ("ontem", "há 3 horas", "2 days ago").
 * Wording comes from Intl.RelativeTimeFormat; under a minute the localized "just now" message is used.
 * `locale` is a BCP-47 tag (see `intlLocale`); `now` is injectable for tests.
 */
export function relativeTime(
	iso: string,
	locale: string = intlLocale(),
	now: number = Date.now()
): string {
	const diff = Math.max(0, now - Date.parse(iso));
	if (diff < MINUTE) return m.time_now({}, { locale: locale.startsWith('pt') ? 'pt' : 'en' });
	const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
	if (diff < HOUR) return rtf.format(-Math.floor(diff / MINUTE), 'minute');
	if (diff < DAY) return rtf.format(-Math.floor(diff / HOUR), 'hour');
	if (diff < MONTH) return rtf.format(-Math.floor(diff / DAY), 'day');
	return rtf.format(-Math.floor(diff / MONTH), 'month');
}

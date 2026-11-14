const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTH = 30 * DAY;

/**
 * Human-readable age of an ISO timestamp ('ontem', 'há 3 horas', '2 days ago').
 * Wording comes from Intl.RelativeTimeFormat for the BCP-47 `locale`; under a minute the
 * caller-supplied, already localized `justNow` text is returned.
 */
export function relativeTime(
	iso: string,
	locale: string,
	justNow: string,
	now: Date = new Date()
): string {
	const diff = Math.max(0, now.getTime() - Date.parse(iso));
	if (diff < MINUTE) return justNow;
	const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
	if (diff < HOUR) return rtf.format(-Math.floor(diff / MINUTE), 'minute');
	if (diff < DAY) return rtf.format(-Math.floor(diff / HOUR), 'hour');
	if (diff < MONTH) return rtf.format(-Math.floor(diff / DAY), 'day');
	return rtf.format(-Math.floor(diff / MONTH), 'month');
}

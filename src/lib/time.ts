const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTH = 30 * DAY;

/**
 * Human-readable age of an ISO timestamp ('ontem', 'há 3 horas', '2 days ago').
 * Wording comes from Intl.RelativeTimeFormat for the BCP-47 `locale`; under a minute the
 * caller-supplied, already localized `justNow` text is returned. An unparseable timestamp gives `null`: the caller
 * then shows its "never synced" text instead of a made-up age (and Intl never gets a NaN to throw on).
 */
export function relativeTime(
	iso: string,
	locale: string,
	justNow: string,
	now: Date = new Date()
): string | null {
	const then = Date.parse(iso);
	if (Number.isNaN(then)) return null;
	const diff = Math.max(0, now.getTime() - then);
	if (diff < MINUTE) return justNow;
	const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
	if (diff < HOUR) return rtf.format(-Math.floor(diff / MINUTE), 'minute');
	if (diff < DAY) return rtf.format(-Math.floor(diff / HOUR), 'hour');
	if (diff < MONTH) return rtf.format(-Math.floor(diff / DAY), 'day');
	return rtf.format(-Math.floor(diff / MONTH), 'month');
}

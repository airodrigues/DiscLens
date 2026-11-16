// What the browser worker has just learned, for the screens that show it live (the dashboard's pressing map). The
// worker publishes after the server stored a batch; nothing here is read from or sent to the server. Answers are only
// kept while a screen is watching (the dashboard), so they never pile up elsewhere.
import { eventsSince, type CountryEvent } from './country-progress';

export const workEvents = $state<{ events: CountryEvent[] }>({ events: [] });

/** The dashboard counts its own timed reload off while answers are still arriving: this long after the last one it reloads again. */
const LIVE_MAP_MS = 2 * 60_000;
let watchers = 0;
let lastEventAt = 0;
const known = new Set<number>();

/** A screen starts showing the answers live; the returned function stops it (and forgets them when nobody watches). */
export function watchCountryEvents(): () => void {
	watchers++;
	return () => {
		watchers = Math.max(0, watchers - 1);
		if (watchers === 0) clearCountryEvents();
	};
}

/** Adds answers, one per release, while someone watches. */
export function publishCountries(events: CountryEvent[]) {
	if (watchers === 0) return;
	const fresh = events.filter((e) => !known.has(e.releaseId));
	if (!fresh.length) return;
	for (const e of fresh) known.add(e.releaseId);
	workEvents.events = [...workEvents.events, ...fresh];
	lastEventAt = Date.now();
}

/** True while a screen watches and an answer arrived in the last two minutes: the map is filling, so no timed reload is needed. */
export const liveMapActive = () => watchers > 0 && Date.now() - lastEventAt < LIVE_MAP_MS;

/** Forgets the answers stored before the server time `readAt`: a read taken then already includes them. */
export function pruneCountryEvents(readAt: number) {
	const keep = eventsSince(workEvents.events, readAt);
	if (keep.length === workEvents.events.length) return;
	workEvents.events = keep;
	known.clear();
	for (const e of keep) known.add(e.releaseId);
}

/** Forgets every answer. */
export function clearCountryEvents() {
	if (workEvents.events.length) workEvents.events = [];
	known.clear();
}

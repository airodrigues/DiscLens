// What the browser worker has just learned, for the screens that show it live (the dashboard's pressing map). The
// worker publishes after the server stored a batch; nothing here is read from or sent to the server.
import type { CountryEvent } from './country-progress';

export const workEvents = $state<{ events: CountryEvent[]; liveMap: boolean }>({ events: [], liveMap: false });

/** Adds answers, one per release. */
export function publishCountries(events: CountryEvent[]) {
	const have = new Set(workEvents.events.map((e) => e.releaseId));
	const fresh = events.filter((e) => !have.has(e.releaseId));
	if (fresh.length) workEvents.events = [...workEvents.events, ...fresh];
}

/** Forgets them: the page data was just loaded from the server and already includes them. */
export function clearCountryEvents() {
	if (workEvents.events.length) workEvents.events = [];
}

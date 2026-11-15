// One shared reactive clock for every freshness decision on the client (Discogs data may not stay on screen past
// six hours). The root layout calls startClock(); until then (server render, tests) `clock.now` is just Date.now().
export const CLOCK_TICK_MS = 60_000;

let value = $state(Date.now());
let running = false;

export const clock = {
	get now(): number {
		const v = value; // always read, so readers subscribe even before the clock starts
		return running ? v : Date.now();
	}
};

/** Starts the single interval (and a refresh when the tab becomes visible). Returns the cleanup. */
export function startClock(onTick?: () => void): () => void {
	running = true;
	const tick = () => {
		value = Date.now();
		onTick?.();
	};
	tick();
	const id = setInterval(tick, CLOCK_TICK_MS);
	const onVisible = () => {
		if (document.visibilityState === 'visible') tick();
	};
	document.addEventListener('visibilitychange', onVisible);
	return () => {
		clearInterval(id);
		document.removeEventListener('visibilitychange', onVisible);
		running = false;
	};
}

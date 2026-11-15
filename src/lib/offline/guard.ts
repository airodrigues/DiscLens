// "Wiped since this operation started" checks, so a slow write that began before a wipe cannot bring data back.
/** In-memory generation counter (the worker). Take a token when an operation starts, ask `valid` right before writing. */
export function createWipeGuard() {
	let generation = 0;
	return {
		token: () => generation,
		wipe: () => {
			generation++;
		},
		valid: (token: number) => token === generation
	};
}

/** Persistent variant (IndexedDB, shared by tabs): true when a wipe happened at or after the moment the save began. */
export function savePredatesWipe(wipedAt: unknown, startedAt: number | undefined): boolean {
	return typeof wipedAt === 'number' && startedAt !== undefined && wipedAt >= startedAt;
}

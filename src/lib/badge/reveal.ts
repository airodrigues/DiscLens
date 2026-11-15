import type { Badge } from '../types';

/** Whether the genre reveal should open: there is a badge and it is not the genre the user already saw (only `seenGenre` matters). */
export function shouldReveal(badge: Badge | null, seenGenre: string | null): boolean {
	return badge !== null && badge.genre !== seenGenre;
}

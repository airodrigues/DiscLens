// Links to the discogs.com pages that hold the data DiscLens shows.
const ORIGIN = 'https://www.discogs.com';

export const releaseUrl = (id: number): string => `${ORIGIN}/release/${id}`;
export const trackSearchUrl = (term: string): string =>
	`${ORIGIN}/search/?type=release&track=${encodeURIComponent(term)}`;
export const collectionUrl = (username: string): string =>
	`${ORIGIN}/user/${encodeURIComponent(username)}/collection`;
export const wantlistUrl = (username: string): string =>
	`${ORIGIN}/wantlist?user=${encodeURIComponent(username)}`;
export const profileUrl = (username: string): string => `${ORIGIN}/user/${encodeURIComponent(username)}`;

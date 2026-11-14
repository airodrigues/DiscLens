// Pure: decides how a release relates to the user's collection and wantlist. Relative imports only.
export interface LibraryEntry {
	releaseId: number;
	masterId: number | null;
	title: string;
	artist: string;
	year: number | null;
	thumb: string | null;
	status: 'have' | 'want';
}

export type MatchStatus = 'have' | 'have-other' | 'want' | 'want-other' | 'none';

/** Precedence: have > want > have-other > want-other > none. A null masterId never matches by master. */
export function matchRelease(r: { id: number; masterId: number | null }, library: LibraryEntry[]): MatchStatus {
	let want = false;
	let haveOther = false;
	let wantOther = false;
	for (const e of library) {
		if (e.releaseId === r.id) {
			if (e.status === 'have') return 'have';
			want = true;
		} else if (r.masterId !== null && e.masterId === r.masterId) {
			if (e.status === 'have') haveOther = true;
			else wantOther = true;
		}
	}
	if (want) return 'want';
	if (haveOther) return 'have-other';
	return wantOther ? 'want-other' : 'none';
}

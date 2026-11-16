import { normalizeText } from './text';

/** Cap on the stored track text of one release. */
export const TRACKS_MAX = 8000;

function cut(lines: string[]): string {
	return lines.join('\n').slice(0, TRACKS_MAX).replace(/\n+$/, '');
}

function collect(entries: unknown, out: string[]): void {
	if (!Array.isArray(entries)) return;
	for (const e of entries) {
		if (typeof e !== 'object' || e === null) continue;
		const t = e as Record<string, unknown>;
		if (t.type_ === 'heading') continue;
		if (t.type_ === 'index') {
			collect(t.sub_tracks, out);
			continue;
		}
		if (typeof t.title !== 'string') continue;
		const title = normalizeText(t.title);
		if (title) out.push(title);
		collect(t.sub_tracks, out);
	}
}

/** Normalized track titles of a Discogs `tracklist`, one per line (headings out, index entries contribute their sub_tracks). */
export function tracksText(tracklist: unknown): string {
	const out: string[] = [];
	collect(tracklist, out);
	return cut(out);
}

/** Re-normalizes a stored/received track text; null when it is not a string. */
export function cleanTracksText(v: unknown): string | null {
	if (typeof v !== 'string') return null;
	return cut(
		v
			.slice(0, TRACKS_MAX * 2)
			.split('\n')
			.map(normalizeText)
			.filter(Boolean)
	);
}

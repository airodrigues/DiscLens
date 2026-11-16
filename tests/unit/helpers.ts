import type { Cookies } from '@sveltejs/kit';
import migration from '../../migrations/0001_init.sql?raw';
import migration2 from '../../migrations/0002_search_text.sql?raw';
import migration3 from '../../migrations/0003_sync_marker.sql?raw';
import migration4 from '../../migrations/0004_sync_restarts.sql?raw';
import migration5 from '../../migrations/0005_fetch_backoff.sql?raw';
import migration6 from '../../migrations/0006_job_state.sql?raw';
import migration7 from '../../migrations/0007_job_retry.sql?raw';
import migration8 from '../../migrations/0008_drop_unused_index.sql?raw';
import migration9 from '../../migrations/0009_prune_indexes.sql?raw';
import migration10 from '../../migrations/0010_badge.sql?raw';
import migration11 from '../../migrations/0011_per_user_data.sql?raw';
import migration12 from '../../migrations/0012_accounts.sql?raw';
import migration13 from '../../migrations/0013_work_indexes.sql?raw';
import migration14 from '../../migrations/0014_reconnect_sync_seen.sql?raw';
import migration15 from '../../migrations/0015_work_cursors.sql?raw';
import migration16 from '../../migrations/0016_legacy_discogs_id.sql?raw';
import migration17 from '../../migrations/0017_release_tracks.sql?raw';

// Test-only random keys (not used anywhere else).
export const TEST_KEY_B64 = 'f4iKAqAj2XWaEvb5Hg3DjDJyojLtGXy5hrimg5QSP7w=';
export const OTHER_KEY_B64 = 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=';

export function statements(sql: string): string[] {
	return sql
		.replaceAll('\r', '')
		.split(/;[ \t]*\n/)
		.map((s) =>
			s
				.split('\n')
				.filter((l) => !l.trim().startsWith('--'))
				.join('\n')
				.trim()
		)
		.filter(Boolean);
}

export async function migrate(db: D1Database): Promise<void> {
	for (const sql of [migration, migration2, migration3, migration4, migration5, migration6, migration7, migration8, migration9, migration10, migration11, migration12, migration13, migration14, migration15, migration16, migration17]) await db.batch(statements(sql).map((s) => db.prepare(s)));
}

export interface SetCall {
	value: string;
	opts: Record<string, unknown>;
}

/** Minimal in-memory stand-in for SvelteKit's `Cookies`, cast to the shape the server modules use. */
export function fakeCookies(
	initial: Record<string, string> = {}
): Cookies & { jar: Map<string, string>; sets: Record<string, SetCall> } {
	const jar = new Map(Object.entries(initial));
	const sets: Record<string, SetCall> = {};
	return {
		jar,
		sets,
		get: (name: string) => jar.get(name),
		set: (name: string, value: string, opts: Record<string, unknown>) => {
			jar.set(name, value);
			sets[name] = { value, opts };
		},
		delete: (name: string) => {
			jar.delete(name);
		}
	} as unknown as Cookies & { jar: Map<string, string>; sets: Record<string, SetCall> };
}

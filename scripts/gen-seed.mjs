// Deterministic generator for seed/dev.sql. Run: node scripts/gen-seed.mjs
// Output rule: one SQL statement per line (the tests and wrangler both load it as-is).
import { writeFileSync } from 'node:fs';
import { normalizeText } from '../src/lib/text.ts';

const q = (v) => (v === null ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`);
const ago = (days) => `strftime('%Y-%m-%dT%H:%M:%SZ','now','-${days} days')`;
const agoH = (hours) => `strftime('%Y-%m-%dT%H:%M:%SZ','now','-${hours} hours')`;
const raw = (s) => ({ raw: s });
const out = [];
const emit = (s) => out.push(s);
const insert = (table, cols, vals) =>
	emit(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${vals.map((v) => (v && v.raw ? v.raw : q(v))).join(',')});`);

const FORMATS = ['LP', '12"', '10"', '7"', 'CD', 'Cassette', 'Other'];
const FORMAT_TEXT = {
	LP: 'Vinyl, LP, Album',
	'12"': 'Vinyl, 12", 45 RPM, EP',
	'10"': 'Vinyl, 10", 33 1/3 RPM',
	'7"': 'Vinyl, 7", 45 RPM, Single',
	CD: 'CD, Album',
	Cassette: 'Cassette, Album',
	Other: 'Box Set'
};
const ADJ = ['Midnight', 'Golden', 'Silent', 'Electric', 'Velvet', 'Broken', 'Distant', 'Neon', 'Crimson', 'Hollow', 'Wild', 'Paper', 'Lunar'];
const NOUN = ['Garden', 'Machine', 'Horizon', 'Parade', 'Letters', 'Echoes', 'Highway', 'Orchestra', 'Mirror', 'Season', 'Harbor'];
const ARTISTS = [
	'Ana Calderon', 'The Blue Ferries', 'Cassius Moon', 'Dona Marta', 'Elektra Quartet', 'Fernando Reis', 'Grupo Maré',
	'Helena Vox', 'Irmãos Solano', 'Juno Park', 'Kilo Kane', 'Lua Nova Trio', 'Mono Arcade', 'Nina Valdez', 'Orquestra Tropical'
];
const GENRES = [
	[['Rock'], ['Indie Rock', 'Post-Punk']],
	[['Electronic'], ['Ambient', 'Techno']],
	[['Jazz'], ['Bossa Nova', 'Cool Jazz']],
	[['Funk / Soul'], ['Disco', 'Funk']],
	[['Latin', 'Rock'], ['MPB', 'Psychedelic Rock']],
	[['Pop'], ['Synth-pop']]
];
const LABELS = ['Blue Door', 'Polar Records', 'Sol Discos', 'Northern Tone', 'Quiet Press', 'Vela', 'Atlas Sound', 'Pinewood'];
const COUNTRIES = ['US', 'UK', 'Brazil', 'Germany', 'Japan', 'France'];

function longTitle() {
	let s = '';
	for (let k = 0; s.length < 200; k++) s += `${ADJ[k % ADJ.length]} ${NOUN[(k * 3) % NOUN.length]} `;
	s = s.slice(0, 180);
	if (s.endsWith(' ')) s = s.slice(0, 179) + '.';
	if (s.length !== 180) throw new Error('long title must be 180 chars');
	return s;
}

function release(id, i, opts = {}) {
	const decade = 1950 + 10 * (i % 8);
	const g = GENRES[i % GENRES.length];
	return {
		id,
		masterId: i % 4 === 0 ? null : 50000 + i,
		title: `${ADJ[i % 13]} ${NOUN[(i * 7) % 11]}`,
		artist: ARTISTS[(i * 4) % ARTISTS.length],
		year: decade + ((i * 3) % 10),
		country: COUNTRIES[i % COUNTRIES.length],
		format: FORMATS[i % 7],
		genres: g[0],
		styles: g[1],
		label: i % 9 === 4 ? null : LABELS[i % LABELS.length],
		thumb: i % 10 === 9 ? null : `https://i.discogs.com/seed-${id}.jpg`,
		...opts
	};
}

const releases = [];
// Demo collection releases: ids 1001..1060.
for (let i = 0; i < 60; i++) {
	const opts = {};
	if (i === 5) Object.assign(opts, { year: null, thumb: null }); // no year AND no thumb
	if (i === 17) opts.year = null;
	if (i === 11 || i === 23) opts.country = null;
	if (i === 9) opts.country = 'German Democratic Republic (GDR)'; // folded into Germany on the map
	if (i === 2 || i === 3) opts.country = 'Europe';
	if (i === 4) opts.country = 'USSR';
	if (i === 29) opts.title = longTitle();
	releases.push(release(1001 + i, i, opts));
}
// Extra releases used only by the "big" user: ids 3001..3070.
// Spread some of them over more pressing countries so the "big" user has more than 8 on the map.
const EXTRA_COUNTRIES = ['Italy', 'Spain', 'Canada', 'Australia', 'Mexico', 'Sweden'];
for (let k = 0; k < 70; k++) releases.push(release(3001 + k, 60 + k, k < 12 ? { country: EXTRA_COUNTRIES[k % EXTRA_COUNTRIES.length] } : {}));
// Badge users: 4 "reveal" (12 items, Latin dominant), 5 "calm" (12 items, Jazz dominant), 6 "tiny" (5 items, below the minimum).
const badgeSets = {
	4: { base: 4001, genres: [...Array(8).fill(['Latin']), ['Rock'], ['Rock'], ['Pop'], ['Pop']], styles: ['MPB', 'Samba'] },
	5: { base: 5001, genres: [...Array(8).fill(['Jazz']), ['Rock'], ['Rock'], ['Pop'], ['Funk / Soul']], styles: ['Bossa Nova', 'Cool Jazz'] },
	6: { base: 6001, genres: [['Rock'], ['Rock'], ['Jazz'], ['Latin'], ['Pop']], styles: ['Indie Rock'] },
	// 31 and 32 ("lazy-a", "lazy-b"): qualifying users whose badge is never computed before their spec's first visit
	// (the lazy-badge e2e opens /badge with one and /collection with the other, as the very first page).
	31: { base: 8001, genres: [...Array(8).fill(['Latin']), ['Rock'], ['Rock'], ['Pop'], ['Pop']], styles: ['MPB', 'Samba'] },
	32: { base: 8101, genres: [...Array(8).fill(['Jazz']), ['Rock'], ['Rock'], ['Pop'], ['Funk / Soul']], styles: ['Bossa Nova', 'Cool Jazz'] }
};
for (const [u, b] of Object.entries(badgeSets))
	b.genres.forEach((g, k) => releases.push(release(b.base + k, 200 + Number(u) * 20 + k, { genres: g, styles: b.styles, title: `${ADJ[(k + Number(u)) % 13]} ${NOUN[(k * 5 + Number(u)) % 11]} (B${u})` })));
// Wantlist releases: ids 2001..2012.
for (let k = 0; k < 12; k++) releases.push(release(2001 + k, 100 + k, { title: `${ADJ[(k + 5) % 13]} ${NOUN[(k * 2) % 11]} (Want)` }));
// User 7 ("stale"): the one want, 2101, has a price checked 7 hours ago.
releases.push(release(2101, 150, { title: 'Stale Price (Want)' }));

emit('-- GENERATED by scripts/gen-seed.mjs. Do not edit by hand. One statement per line.');
for (const t of ['sync_state', 'sessions', 'collection_value', 'wants', 'collection_items', 'folders', 'fetch_backoff', 'price_snapshots', 'release_prices', 'releases', 'users'])
	emit(`DELETE FROM ${t};`);

// Dominant genre with the app's rules: a genre counts once per item, ties by plain code-unit order.
const byId = new Map(releases.map((r) => [r.id, r]));
function dominantGenre(ids) {
	const counts = new Map();
	for (const id of ids) for (const g of new Set(byId.get(id).genres)) counts.set(g, (counts.get(g) ?? 0) + 1);
	return [...counts].sort(([a, x], [b, y]) => y - x || (a < b ? -1 : a > b ? 1 : 0))[0][0];
}
const ids1 = Array.from({ length: 60 }, (_, i) => 1001 + i);
const ids3 = [...ids1, ...Array.from({ length: 70 }, (_, k) => 3001 + k)];
// Users 1 and 3 have already seen their badge reveal, so no existing flow is covered by the overlay.
const USER_COLS = ['id', 'username', 'currency', 'locale', 'token_enc', 'created_at', 'last_sync_at', 'badge_seen_genre', 'discogs_id'];
insert('users', USER_COLS, [1, 'demo', 'BRL', 'pt', null, raw(ago(90)), raw(agoH(1)), dominantGenre(ids1), 1]);
insert('users', USER_COLS, [2, 'empty', 'USD', 'en', null, raw(ago(10)), null, null, 2]);
insert('users', USER_COLS, [3, 'big', 'USD', 'en', null, raw(ago(200)), raw(agoH(1)), dominantGenre(ids3), 3]);
insert('users', USER_COLS, [4, 'reveal', 'USD', 'en', null, raw(ago(30)), raw(agoH(1)), null, 4]);
insert('users', USER_COLS, [5, 'calm', 'USD', 'en', null, raw(ago(30)), raw(agoH(1)), null, 5]);
insert('users', USER_COLS, [6, 'tiny', 'USD', 'en', null, raw(ago(30)), raw(agoH(1)), null, 6]);
// Its last sync (2 days) and its want's price (7 h) are older than six hours: the freshness e2e uses it.
insert('users', USER_COLS, [7, 'stale', 'USD', 'pt', null, raw(ago(30)), raw(ago(2)), null, 7]);
insert('users', USER_COLS, [31, 'lazy-a', 'USD', 'en', null, raw(ago(30)), raw(agoH(1)), null, 31]);
insert('users', USER_COLS, [32, 'lazy-b', 'USD', 'en', null, raw(ago(30)), raw(agoH(1)), null, 32]);

// Every release row belongs to one user (Discogs data is kept per user): each user gets a row for every release it
// holds in the collection or on the wantlist.
const holdings = new Map([
	[1, [...ids1, ...Array.from({ length: 12 }, (_, k) => 2001 + k)]],
	[3, ids3],
	[7, [2101]],
	...Object.entries(badgeSets).map(([u, b]) => [Number(u), b.genres.map((_, k) => b.base + k)])
]);
// Stored track titles (song search). User 1 has read every release; releases 1001 and 2001 carry "Lua de Março".
// User 3 is half read (even positions) and half not yet (tracks_at NULL); none of its releases has that song.
// Other users keep both columns NULL.
const SONGS = ['Estrada Azul', 'Casa de Vidro', 'Tarde em Copacabana', 'Chuva de Verao', 'Samba do Mar', 'Noite Clara', 'Rio de Janeiro', 'Cancao da Serra'];
const trackTitles = (userId, id, n) => {
	const own = [SONGS[n % SONGS.length], SONGS[(n * 3 + 1) % SONGS.length], normalizeText(`Faixa ${n + 1}`)];
	if (userId === 1 && (id === 1001 || id === 2001)) own.splice(1, 0, normalizeText('Lua de Março'));
	// Titles are joined with SQL char(10) so the generated file keeps one statement per line.
	return raw(own.map((t) => q(normalizeText(t))).join('||char(10)||'));
};
const trackAt = raw("strftime('%Y-%m-%dT%H:%M:%SZ','now','-1 days')");
for (const [userId, ids] of holdings)
	for (const [n, id] of ids.entries()) {
		const r = byId.get(id);
		const read = userId === 1 || (userId === 3 && n % 2 === 0);
		insert('releases', ['user_id', 'id', 'master_id', 'title', 'artist', 'year', 'country', 'format', 'format_text', 'genres', 'styles', 'label', 'thumb', 'enriched_at', 'search_text', 'tracks_text', 'tracks_at'], [
		userId, r.id, r.masterId, r.title, r.artist, r.year, r.country, r.format, FORMAT_TEXT[r.format],
		JSON.stringify(r.genres), JSON.stringify(r.styles), r.label, r.thumb, raw(ago(5)),
		normalizeText(`${r.title} ${r.artist}`),
		read ? trackTitles(userId, id, n) : null,
		read ? trackAt : null
	]);
	}

function collection(userId, releaseIds, folderNames) {
	const counts = folderNames.map(() => 0);
	releaseIds.forEach((rid, n) => {
		const f = n % folderNames.length;
		counts[f]++;
		insert('collection_items', ['user_id', 'instance_id', 'release_id', 'folder_id', 'date_added'], [userId, 100000 * userId + n + 1, rid, f + 1, raw(ago(3 + n * 5))]);
	});
	folderNames.forEach((name, f) => insert('folders', ['user_id', 'id', 'name', 'count'], [userId, f + 1, name, counts[f]]));
}
collection(1, ids1, ['Uncategorized', 'Favorites', 'To sell']);
collection(3, ids3, ['Uncategorized', 'Listening', 'Archive']);

for (const [u, b] of Object.entries(badgeSets)) collection(Number(u), b.genres.map((_, k) => b.base + k), ['Uncategorized']);

for (let k = 0; k < 12; k++) insert('wants', ['user_id', 'release_id', 'date_added'], [1, 2001 + k, raw(ago(2 + k * 3))]);
insert('wants', ['user_id', 'release_id', 'date_added'], [7, 2101, raw(ago(3))]);
insert('release_prices', ['user_id', 'release_id', 'lowest_price', 'num_for_sale', 'checked_at'], [7, 2101, 19.9, 4, raw(agoH(7))]);

insert('collection_value', ['user_id', 'minimum', 'median', 'maximum', 'fetched_at'], [1, 'R$52,100.00', 'R$86,400.00', 'R$141,900.00', raw(agoH(1))]);

// Price snapshots of user 1 (BRL), 30 days: offsets 29..0 days ago, 0 = today (UTC).
//  2001 drop: earlier days alternate 98/102 (avg 100), today 82 (-18%).
//  2002 back: 22 earlier days ~80 with copies, last 7 earlier days none, today 85 with copies.
//  2003 flat at 60; 2004 rising (today is the highest): none of drop/back/lowest.
const snaps = [];
for (let d = 29; d >= 0; d--) {
	snaps.push([2001, d, d === 0 ? 82 : d % 2 ? 98 : 102, 5]);
	if (d === 0) snaps.push([2002, d, 85, 3]);
	else if (d <= 7) snaps.push([2002, d, null, 0]);
	else snaps.push([2002, d, d % 2 ? 78 : 82, 4]);
	snaps.push([2003, d, 60, 6]);
	snaps.push([2004, d, 40 + (29 - d) * 0.5, 2]);
}
for (const [rid, d, price, n] of snaps)
	insert('price_snapshots', ['user_id', 'release_id', 'day', 'lowest_price', 'num_for_sale'], [1, rid, raw(`date('now','-${d} days')`), price, n]);

// Current prices for wants 2001..2008 (the first four mirror today's snapshot); 2009..2012 have none.
const current = { 2001: [82, 5], 2002: [85, 3], 2003: [60, 6], 2004: [54.5, 2], 2005: [120, 9], 2006: [35.9, 1], 2007: [null, 0], 2008: [210, 4] };
for (const [rid, [price, n]] of Object.entries(current))
	insert('release_prices', ['user_id', 'release_id', 'lowest_price', 'num_for_sale', 'checked_at'], [1, Number(rid), price, n, raw(ago(0))]);

writeFileSync(new URL('../seed/dev.sql', import.meta.url), out.join('\n') + '\n');
console.log(`seed/dev.sql: ${out.length} lines`);

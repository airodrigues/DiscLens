// One-off, read-only probe of the real Discogs API. Loads credentials from .dev.vars itself and
// never prints them. Run: node scripts/discogs-probe.mjs   (about 8 requests)
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const vars = Object.fromEntries(
	readFileSync(new URL('../.dev.vars', import.meta.url), 'utf8')
		.split(/\r?\n/)
		.filter((l) => /^[A-Z_]+=/.test(l))
		.map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()])
);
const key = vars.DISCOGS_CONSUMER_KEY;
const secret = vars.DISCOGS_CONSUMER_SECRET;
if (!key || !secret) throw new Error('DISCOGS_CONSUMER_KEY / DISCOGS_CONSUMER_SECRET missing in .dev.vars');

const UA = 'DiscLens/1.0 +https://toolcraftweb.com/disclens';
const BASE = 'https://api.discogs.com';
const auth = { Authorization: `Discogs key=${key}, secret=${secret}`, 'User-Agent': UA, Accept: 'application/json' };
const rate = (r) => ({
	limit: r.headers.get('x-discogs-ratelimit'),
	used: r.headers.get('x-discogs-ratelimit-used'),
	remaining: r.headers.get('x-discogs-ratelimit-remaining')
});
const out = {};

async function get(path) {
	const r = await fetch(BASE + path, { headers: auth });
	let body = null;
	try {
		body = await r.json();
	} catch {}
	return { status: r.status, rate: rate(r), body };
}

// (a) PLAINTEXT on request_token
{
	const header =
		`OAuth oauth_consumer_key="${key}", oauth_nonce="${randomBytes(8).toString('hex')}", ` +
		`oauth_signature="${secret}&", oauth_signature_method="PLAINTEXT", ` +
		`oauth_timestamp="${Math.floor(Date.now() / 1000)}", ` +
		`oauth_callback="${encodeURIComponent('https://toolcraftweb.com/disclens/auth/callback')}"`;
	const r = await fetch(`${BASE}/oauth/request_token`, { headers: { Authorization: header, 'User-Agent': UA } });
	const text = await r.text();
	const p = new URLSearchParams(text);
	out.a = { status: r.status, tokenIssued: p.has('oauth_token') && p.has('oauth_token_secret'), callbackConfirmed: p.get('oauth_callback_confirmed') };
	if (!out.a.tokenIssued) out.a.errorText = text.replaceAll(key, '<key>').replaceAll(secret, '<secret>').slice(0, 200);
}

// (b) collection item shape
for (const user of ['rodneyfool', 'mrbungle', 'susan.boyle']) {
	const r = await get(`/users/${user}/collection/folders/0/releases?per_page=1`);
	if (r.status === 200 && r.body?.releases?.length) {
		const bi = r.body.releases[0].basic_information;
		out.b = {
			user,
			itemKeys: Object.keys(r.body.releases[0]),
			basicInformationKeys: Object.keys(bi),
			has: Object.fromEntries(['master_id', 'country', 'year', 'formats', 'genres', 'styles', 'labels', 'thumb', 'cover_image'].map((k) => [k, k in bi])),
			masterIdValue: bi.master_id,
			formatsKeys: bi.formats?.[0] ? Object.keys(bi.formats[0]) : null,
			labelsKeys: bi.labels?.[0] ? Object.keys(bi.labels[0]) : null,
			paginationKeys: Object.keys(r.body.pagination ?? {})
		};
		break;
	}
	out.b = { triedUser: user, status: r.status, note: 'no public collection found' };
}

// (c) + (d) release with curr_abbr, twice for the rate counter
const c1 = await get('/releases/249504?curr_abbr=BRL');
const c2 = await get('/releases/249504?curr_abbr=BRL');
out.c = {
	status: c1.status,
	hasLowestPrice: 'lowest_price' in (c1.body ?? {}),
	lowest_price: c1.body?.lowest_price,
	hasNumForSale: 'num_for_sale' in (c1.body ?? {}),
	num_for_sale: c1.body?.num_for_sale,
	releaseKeys: Object.keys(c1.body ?? {})
};
// (e) search twice
const e1 = await get('/database/search?q=nevermind&type=release&per_page=1');
const e2 = await get('/database/search?q=nevermind&type=release&per_page=1');
out.d = { calls: [c1.rate, c2.rate, e1.rate, e2.rate] };
const res = e1.body?.results?.[0];
out.e = { status: e1.status, resultKeys: res ? Object.keys(res) : null, sample: res ? { type: res.type, title: res.title, master_id: res.master_id, year: res.year, country: res.country, format: res.format, barcodeCount: res.barcode?.length, thumb: typeof res.thumb } : null };
console.log(JSON.stringify(out, null, 2));

// Generates the static world map: static/geo/world-110m.json ({id, d}[]) and src/lib/geo/map-ids.json.
// Outlines: Natural Earth (public domain) via the world-atlas package. Run: npm run map:gen
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { feature } from 'topojson-client';
import { geoNaturalEarth1, geoPath } from 'd3-geo';

const require = createRequire(import.meta.url);
const topo = require('world-atlas/countries-110m.json');

const fc = feature(topo, topo.objects.countries);
fc.features = fc.features.filter((f) => f.properties.name !== 'Antarctica');
const W = 960;
const H = 470;
const proj = geoNaturalEarth1().fitExtent([[4, 4], [W - 4, H - 4]], fc);
const path = geoPath(proj).digits(1);
const rows = fc.features
	.map((f) => ({ id: f.id ?? null, d: path(f) }))
	.filter((r) => r.d);

const map = JSON.stringify(rows);
writeFileSync(new URL('../static/geo/world-110m.json', import.meta.url), map);
const ids = [...new Set(rows.map((r) => r.id).filter((id) => id !== null))].sort();
writeFileSync(new URL('../src/lib/geo/map-ids.json', import.meta.url), JSON.stringify(ids) + '\n');
console.log(rows.length, 'features,', ids.length, 'ids,', map.length, 'bytes');

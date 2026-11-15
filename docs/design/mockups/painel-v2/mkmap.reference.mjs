import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const geoDir = process.argv[2];
const out = process.argv[3];
const require = createRequire(geoDir + '/package.json');
const topo = require('world-atlas/countries-110m.json');
const { feature } = require('topojson-client');
const d3 = await import('file:///' + geoDir.replace(/\\/g, '/') + '/node_modules/d3-geo/src/index.js');

const fc = feature(topo, topo.objects.countries);
fc.features = fc.features.filter((f) => f.properties.name !== 'Antarctica');
const W = 960, H = 470;
const proj = d3.geoNaturalEarth1().fitExtent([[4, 4], [W - 4, H - 4]], fc);
const path = d3.geoPath(proj).digits(1);
const rows = fc.features
	.map((f) => ({ id: f.id ?? f.properties.name, name: f.properties.name, d: path(f) }))
	.filter((r) => r.d);
writeFileSync(out, JSON.stringify(rows));
console.log(rows.length, 'countries', JSON.stringify(rows).length, 'bytes');

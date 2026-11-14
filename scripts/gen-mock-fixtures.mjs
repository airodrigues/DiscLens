// Generates the deterministic mock collection/wantlist fixtures for user "mockuser".
// Run: node scripts/gen-mock-fixtures.mjs   (output: src/lib/server/discogs/fixtures/mockuser-*.json)
import { writeFileSync } from 'node:fs';

const OUT = new URL('../src/lib/server/discogs/fixtures/', import.meta.url);
const ARTISTS = ['Pavement', 'Cocteau Twins', 'Nina Simone', 'Gilberto Gil', 'Boards of Canada', 'Os Mutantes', 'Can', 'Stereolab', 'Joni Mitchell', 'Sade'];
const WORDS = ['Midnight', 'Golden', 'Silent', 'Electric', 'Velvet', 'Broken', 'Distant', 'Neon', 'Crimson', 'Hollow'];
const NOUNS = ['Garden', 'Signals', 'Harbour', 'Letters', 'Machine', 'Season', 'Echoes', 'Window', 'Orbit', 'River'];
const GENRES = [['Rock'], ['Electronic'], ['Jazz'], ['Funk / Soul'], ['Latin', 'Pop']];
const FORMATS = [
	[{ name: 'Vinyl', qty: '1', descriptions: ['LP', 'Album'] }],
	[{ name: 'CD', qty: '1', descriptions: ['Album'] }],
	[{ name: 'Vinyl', qty: '1', descriptions: ['7"', '45 RPM', 'Single'] }],
	[{ name: 'Cassette', qty: '1', descriptions: ['Album'] }],
	[{ name: 'Vinyl', qty: '1', descriptions: ['12"', '33 ⅓ RPM', 'EP'] }]
];

const artist = (name, id) => ({ name, anv: '', join: '', role: '', tracks: '', id, resource_url: `https://api.discogs.com/artists/${id}` });

function basic(id, i) {
	return {
		id,
		master_id: 800000 + i,
		master_url: `https://api.discogs.com/masters/${800000 + i}`,
		resource_url: `https://api.discogs.com/releases/${id}`,
		thumb: `https://i.discogs.com/mock-${id}.jpg`,
		cover_image: `https://i.discogs.com/mock-${id}-full.jpg`,
		title: `${WORDS[i % 10]} ${NOUNS[(i * 3) % 10]}`,
		year: 1970 + ((i * 7) % 50),
		formats: FORMATS[i % 5],
		labels: [{ name: `Mock Label ${i % 6}`, catno: `ML-${100 + i}`, entity_type: '1', entity_type_name: 'Label', id: 5000 + (i % 6), resource_url: `https://api.discogs.com/labels/${5000 + (i % 6)}` }],
		artists: [artist(ARTISTS[i % 10], 7000 + (i % 10))],
		genres: GENRES[i % 5],
		styles: i % 2 ? ['Indie Rock'] : ['Ambient', 'Downtempo']
	};
}

const items = [];
for (let i = 0; i < 150; i++) {
	const releaseId = 500000 + i;
	const b = basic(releaseId, i);
	if (i === 1) { b.year = 0; b.master_id = 0; b.master_url = ''; }
	if (i === 2) b.artists = [artist('Caetano Veloso', 7101), artist('Gal Costa', 7102)];
	if (i === 3) b.artists = [artist('Nirvana (2)', 7103)];
	if (i === 4) b.thumb = '';
	if (i === 5) { b.title = 'Canção do Mar'; b.artists = [artist('Zé Ramalho', 7104)]; }
	if (i === 6) { b.title = 'Música Eletrônica'; b.artists = [artist('Björk', 7105)]; }
	if (i === 149) {
		// The same release again, as a second copy (different instance_id).
		Object.assign(b, basic(500000, 0));
	}
	items.push({
		id: b.id,
		instance_id: 7000000 + i,
		folder_id: 1 + (i % 2),
		date_added: `2024-${String(1 + (i % 12)).padStart(2, '0')}-${String(1 + (i % 28)).padStart(2, '0')}T12:00:00-07:00`,
		rating: 0,
		basic_information: b
	});
}

const wants = [];
for (let i = 0; i < 12; i++) {
	wants.push({
		id: 600000 + i,
		rating: 0,
		notes: '',
		date_added: `2025-0${1 + (i % 9)}-1${i % 10}T09:00:00-07:00`,
		basic_information: basic(600000 + i, 200 + i)
	});
}

const folders = {
	folders: [
		{ id: 0, name: 'All', count: 150, resource_url: 'https://api.discogs.com/users/mockuser/collection/folders/0' },
		{ id: 1, name: 'Uncategorized', count: 75, resource_url: 'https://api.discogs.com/users/mockuser/collection/folders/1' },
		{ id: 2, name: 'Favorites', count: 75, resource_url: 'https://api.discogs.com/users/mockuser/collection/folders/2' }
	]
};
const value = { minimum: 'R$ 1.200,00', median: 'R$ 3.400,00', maximum: 'R$ 9.800,00' };

const write = (name, data) => writeFileSync(new URL(name, OUT), JSON.stringify(data, null, '\t') + '\n');
write('mockuser-collection.json', items);
write('mockuser-wants.json', wants);
write('mockuser-folders.json', folders);
write('mockuser-value.json', value);

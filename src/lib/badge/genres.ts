// Badge art per Discogs genre, copied from docs/design/mockups/selo/Selo.dc.html (circle/ellipse helpers expanded to
// literal paths). Keys are the exact Discogs genre names; slugs name the reveal animation classes (Animacao.dc.html).
// The colors are fixed per genre and are not chart slot colors.
export interface GenreArt {
	key: string;
	slug: string;
	color: string;
	paths: string[];
}

export const GENRE_ART: Record<string, GenreArt> = {
	"Rock": {
		key: "Rock",
		slug: 'rock',
		color: '#D9603F',
		paths: [
			'M 36 14 L 22 35 L 31 35 L 27 50 L 43 28 L 34 28 Z'
		]
	},
	"Latin": {
		key: "Latin",
		slug: 'latin',
		color: '#BA7C30',
		paths: [
			'M 16 23 a 8 8 0 1 0 16 0 a 8 8 0 1 0 -16 0',
			'M 28 30 L 37 49',
			'M 33 22 a 8 8 0 1 0 16 0 a 8 8 0 1 0 -16 0',
			'M 37 29 L 28 49',
			'M 20 21 l 2 2 M 24 18 l 2 2 M 39 19 l 2 2 M 43 23 l 2 2'
		]
	},
	"Jazz": {
		key: "Jazz",
		slug: 'jazz',
		color: '#6F7FE6',
		paths: [
			'M 38 14 L 38 36 A 9 9 0 0 1 20 36 L 20 32',
			'M 20 32 L 16 28',
			'M 38 14 L 44 12',
			'M 38 21 L 34 21 M 38 26 L 34 26 M 38 31 L 34 31',
			'M 26 37 a 3 3 0 1 0 6 0 a 3 3 0 1 0 -6 0'
		]
	},
	"Electronic": {
		key: "Electronic",
		slug: 'electronic',
		color: '#3F8FD0',
		paths: [
			'M 12 38 L 19 38 L 19 26 L 26 26 L 26 38 L 33 38 L 33 26 L 40 26 L 40 38 L 47 38 L 47 26 L 52 26'
		]
	},
	"Funk / Soul": {
		key: "Funk / Soul",
		slug: 'funk',
		color: '#C95E8C',
		paths: [
			'M 19 34 a 13 13 0 1 0 26 0 a 13 13 0 1 0 -26 0',
			'M 19 34 L 45 34 M 32 21 L 32 47 M 22 26 L 42 26 M 22 42 L 42 42',
			'M 32 21 L 32 12'
		]
	},
	"Hip Hop": {
		key: "Hip Hop",
		slug: 'hiphop',
		color: '#9A74D1',
		paths: [
			'M 15 25 L 49 25 L 49 46 L 15 46 Z',
			'M 18 36 a 6 6 0 1 0 12 0 a 6 6 0 1 0 -12 0',
			'M 34 36 a 6 6 0 1 0 12 0 a 6 6 0 1 0 -12 0',
			'M 22 25 L 22 19 L 42 19 L 42 25',
			'M 30 30 L 34 30'
		]
	},
	"Pop": {
		key: "Pop",
		slug: 'pop',
		color: '#2A9E8F',
		paths: [
			'M 32 12 L 36 28 L 52 32 L 36 36 L 32 52 L 28 36 L 12 32 L 28 28 Z',
			'M 47 14 l 0 6 M 44 17 l 6 0'
		]
	},
	"Classical": {
		key: "Classical",
		slug: 'classical',
		color: '#B38A24',
		paths: [
			'M 14 22 L 50 22 L 50 44 L 14 44 Z',
			'M 23 22 L 23 44 M 32 22 L 32 44 M 41 22 L 41 44',
			'M 20 22 L 20 34 L 26 34 L 26 22 M 38 22 L 38 34 L 44 34 L 44 22'
		]
	},
	"Reggae": {
		key: "Reggae",
		slug: 'reggae',
		color: '#7F9832',
		paths: [
			'M 32 50 Q 35 38 32 27',
			'M 32 27 Q 23 20 13 25 M 32 27 Q 41 20 51 25 M 32 27 Q 27 16 18 14 M 32 27 Q 37 16 46 14',
			'M 20 50 L 44 50'
		]
	},
	"Blues": {
		key: "Blues",
		slug: 'blues',
		color: '#4F78B8',
		paths: [
			'M 12 26 L 52 26 L 52 38 L 12 38 Z',
			'M 17 32 L 19 32 M 23 32 L 25 32 M 29 32 L 31 32 M 35 32 L 37 32 M 41 32 L 43 32 M 47 32 L 49 32',
			'M 18 44 Q 32 50 46 44'
		]
	},
	"Folk, World, & Country": {
		key: "Folk, World, & Country",
		slug: 'folk',
		color: '#A8763E',
		paths: [
			'M 25 30 a 7 7 0 1 0 14 0 a 7 7 0 1 0 -14 0',
			'M 23 42 a 9 9 0 1 0 18 0 a 9 9 0 1 0 -18 0',
			'M 29 40 a 3 3 0 1 0 6 0 a 3 3 0 1 0 -6 0',
			'M 32 23 L 32 10',
			'M 29 10 L 35 10'
		]
	},
	"Stage & Screen": {
		key: "Stage & Screen",
		slug: 'stage',
		color: '#B05A7A',
		paths: [
			'M 15 29 L 49 29 L 49 48 L 15 48 Z',
			'M 15 29 L 17 20 L 50 15 L 51 23 L 16 28',
			'M 24 19 L 27 26 M 33 17.5 L 36 24.5 M 42 16 L 45 23'
		]
	},
	"Brass & Military": {
		key: "Brass & Military",
		slug: 'brass',
		color: '#8F897E',
		paths: [
			'M 17 30 a 15 5 0 1 0 30 0 a 15 5 0 1 0 -30 0',
			'M 17 30 L 17 42 A 15 5 0 0 0 47 42 L 47 30',
			'M 20 12 L 33 27 M 44 12 L 31 27'
		]
	},
	"Children's": {
		key: "Children's",
		slug: 'children',
		color: '#4FA89A',
		paths: [
			'M 21 25 a 11 13 0 1 0 22 0 a 11 13 0 1 0 -22 0',
			'M 30 38 L 32 41 L 34 38',
			'M 32 41 Q 27 46 32 52'
		]
	},
	"Non-Music": {
		key: "Non-Music",
		slug: 'nonmusic',
		color: '#7A756C',
		paths: [
			'M 14 16 L 50 16 L 50 38 L 30 38 L 21 47 L 21 38 L 14 38 Z',
			'M 23 27 L 25 27 M 31 27 L 33 27 M 39 27 L 41 27'
		]
	},
};

const FALLBACK: GenreArt = { key: '', slug: 'fallback', color: '#8F897E', paths: [] };

/** The art of a genre; an unknown genre gets a neutral label with no pictogram. */
export function genreArt(genre: string): GenreArt {
	return GENRE_ART[genre] ?? { ...FALLBACK, key: genre };
}

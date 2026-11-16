import type { MatchStatus } from './match';

export type FormatBucket = 'LP' | '12"' | '10"' | '7"' | 'CD' | 'Cassette' | 'Other';

export interface ReleaseSummary {
	id: number;
	masterId: number | null;
	title: string;
	artist: string;
	year: number | null;
	country: string | null;
	format: FormatBucket;
	formatText: string;
	genres: string[];
	styles: string[];
	label: string | null;
	thumb: string | null;
}

export interface CollectionItem extends ReleaseSummary {
	instanceId: number;
	folderId: number;
	dateAdded: string;
}

export interface WantItem extends ReleaseSummary {
	dateAdded: string;
	lowestPrice: number | null;
	numForSale: number | null;
	/** When the price above was last checked (ISO); null = never. Shown only while fresh (src/lib/freshness.ts). */
	priceCheckedAt: string | null;
}

/** day = 'YYYY-MM-DD' (UTC) */
export interface PricePoint {
	day: string;
	lowestPrice: number | null;
	numForSale: number;
}

/**
 * What the deal rule needs to know about one wanted release, summed up from its daily price snapshots (the last 60
 * days, one currency) by a single SQL aggregate. "Earlier" means a day before today.
 */
export interface DealInputs {
	/** Number of snapshots in the window (any day, any price). */
	points: number;
	/** Today's lowest price; null when there is no snapshot for today or it has no price. */
	todayPrice: number | null;
	/** Today's copies for sale; null when there is no snapshot for today. */
	todayCopies: number | null;
	/** Copies for sale in the most recent earlier snapshot; null when there is none. */
	previousCopies: number | null;
	/** Earlier priced snapshots of the last 30 days: how many and their sum. */
	recentCount: number;
	recentSum: number;
	/** All earlier priced snapshots: how many and the lowest price. */
	earlierCount: number;
	earlierMin: number | null;
}

export interface Folder {
	id: number;
	name: string;
	count: number;
}

export interface CollectionValue {
	minimum: string;
	median: string;
	maximum: string;
	/** When Discogs was last asked for the value (ISO). Shown only while fresh. */
	fetchedAt: string;
}

export interface User {
	id: number;
	username: string;
	currency: string;
	locale: 'pt' | 'en';
}

export interface CollectionFilter {
	folderId?: number;
	format?: FormatBucket;
	/** First year of the decade, e.g. 1970 means 1970-1979. */
	decade?: number;
	genre?: string;
	/** Accent- and case-insensitive; every whitespace-separated term must appear in title or artist. */
	q?: string;
	/** 1-based. */
	page?: number;
}

/** A wantlist item worth flagging, with why. `dropPct` is set for reason 'drop'. */
export interface Deal {
	want: WantItem;
	reason: 'drop' | 'lowest' | 'back';
	dropPct: number | null;
}

/** A search result or edition, with how it relates to the user's collection and wantlist. */
export type ReleaseWithStatus = ReleaseSummary & { status: MatchStatus };

/** Answer of POST /api/release/[id]/match: the price is in the user currency. `priceUpdating`: the currency changed meanwhile, so no price is shown or stored. */
export interface ReleaseDetail {
	release: ReleaseSummary;
	lowestPrice: number | null;
	numForSale: number;
	currency: string;
	status: MatchStatus;
	otherVersions: ReleaseWithStatus[];
	priceUpdating?: boolean;
}

/** The collection genre badge: the dominant genre, its share of the collection and its strongest styles. */
export interface Badge {
	genre: string;
	count: number;
	total: number;
	percent: number;
	styles: string[];
}

/** `seenGenre` is the genre whose reveal the user already saw (null = none). */
export interface BadgeState {
	badge: Badge | null;
	seenGenre: string | null;
}

/** Answer of GET /api/search/tracks: the user's releases with a track title matching the term; `read` of `total` held releases have their tracks stored. */
export interface TrackLibraryAnswer {
	results: ReleaseWithStatus[];
	/** More than the 50 returned matched. */
	more: boolean;
	read: number;
	total: number;
}

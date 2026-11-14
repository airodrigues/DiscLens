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
}

/** day = 'YYYY-MM-DD' (UTC) */
export interface PricePoint {
	day: string;
	lowestPrice: number | null;
	numForSale: number;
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

/** Answer of GET /api/release/[id]: the price is in the user currency. */
export interface ReleaseDetail {
	release: ReleaseSummary;
	lowestPrice: number | null;
	numForSale: number;
	currency: string;
	status: MatchStatus;
	otherVersions: ReleaseWithStatus[];
}

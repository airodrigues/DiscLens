// A Discogs answer that was not a success. The Worker no longer calls Discogs (the browser does, with URLs signed by
// sign.ts), so this only carries a status through the validators and the log helpers. Relative imports only.
export class DiscogsError extends Error {
	status: number;
	constructor(status: number, message: string) {
		super(message);
		this.name = 'DiscogsError';
		this.status = status;
	}
}

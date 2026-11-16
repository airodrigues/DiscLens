// The server answers 403 `{error: 'reconnect_needed'}` once it has flagged the account because Discogs refused its token
// (a 401 here would mean "no session at all"). Shared by the sync, the background worker and the Garimpo client.
export async function isReconnectAnswer(res: Response): Promise<boolean> {
	if (res.status !== 403) return false;
	const body = (await res.clone().json().catch(() => null)) as { error?: unknown } | null;
	return body?.error === 'reconnect_needed';
}

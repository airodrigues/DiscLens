import { discogsEnv } from '../../../../lib/server/discogs-env';
import { answerMockUrl, isLocalHost, mockActive } from '../../../../lib/server/discogs/mock';
import type { RequestHandler } from './$types';

// Local stand-in for api.discogs.com so the browser can be pointed at fixtures. 404 outside mock mode / off localhost.
export const GET: RequestHandler = async ({ params, url }) => {
	if (!isLocalHost(url.hostname) || !mockActive(discogsEnv(url))) return new Response('Not found', { status: 404 });
	const target = new URL(`https://api.discogs.com/${params.path}`);
	for (const [k, v] of url.searchParams) if (!k.startsWith('oauth_')) target.searchParams.append(k, v);
	const res = await answerMockUrl(target);
	const headers = new Headers(res.headers);
	headers.set('access-control-allow-origin', '*');
	return new Response(res.body, { status: res.status, headers });
};

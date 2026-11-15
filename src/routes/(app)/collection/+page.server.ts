import { env } from 'cloudflare:workers';
import { loadCollectionPage } from '../../../lib/server/collection-page';
import { requireUser } from '../../../lib/server/require-user';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => loadCollectionPage(env.DB, requireUser(locals), url.searchParams);

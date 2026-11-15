import { env } from 'cloudflare:workers';
import { loadCollectionPage } from '../../../lib/server/collection-page';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => loadCollectionPage(env.DB, locals.user!, url.searchParams);

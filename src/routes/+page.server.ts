import { redirect } from '@sveltejs/kit';
import { href } from '#lib/i18n.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
	if (locals.user) redirect(303, href('/dashboard'));
};

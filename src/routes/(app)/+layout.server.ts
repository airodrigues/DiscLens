import { redirect } from '@sveltejs/kit';
import { href } from '#lib/i18n.js';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals }) => {
	if (!locals.user) redirect(303, href('/'));
};

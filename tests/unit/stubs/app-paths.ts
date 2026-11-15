// Stand-in for SvelteKit's `$app/paths` in unit tests (the kit plugin is not loaded there): base path /disclens.
export const base = '/disclens';
export const resolve = (path: string) => `${base}${path === '/' ? '/' : path}`;

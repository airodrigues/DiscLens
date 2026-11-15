/**
 * A D1 stand-in that counts round trips (a call outside a batch, or one whole db.batch(); that is what the 50-queries
 * limit of Workers Free counts), the rows they return and the largest bind list, delegating to the real binding.
 */
export function countingDb(db: D1Database) {
	const stats = { trips: 0, rows: 0, maxBinds: 0, sqls: [] as string[] };
	const raw = new WeakMap<object, D1PreparedStatement>();
	const rowsOf = (r: unknown): number => {
		const res = r as { results?: unknown[] } | null;
		return Array.isArray(res?.results) ? res.results.length : r ? 1 : 0;
	};
	const wrap = (stmt: D1PreparedStatement): D1PreparedStatement => {
		const proxy = new Proxy(stmt, {
			get(t, p) {
				const m = Reflect.get(t, p, t);
				if (p === 'all' || p === 'first' || p === 'run' || p === 'raw') {
					return async (...a: unknown[]) => {
						stats.trips++;
						const out = await (m as (...x: unknown[]) => Promise<unknown>).apply(t, a);
						stats.rows += p === 'first' ? rowsOf(out) : Array.isArray(out) ? out.length : rowsOf(out);
						return out;
					};
				}
				if (p === 'bind') {
					return (...args: unknown[]) => {
						stats.maxBinds = Math.max(stats.maxBinds, args.length);
						return wrap(t.bind(...args));
					};
				}
				return typeof m === 'function' ? m.bind(t) : m;
			}
		});
		raw.set(proxy, stmt);
		return proxy;
	};
	const wrapped = new Proxy(db, {
		get(target, prop) {
			const v = Reflect.get(target, prop, target);
			if (prop === 'batch') {
				return async (...a: Parameters<D1Database['batch']>) => {
					stats.trips++;
					const out = await target.batch(a[0].map((x) => raw.get(x) ?? x));
					for (const r of out) stats.rows += (r.results as unknown[] | undefined)?.length ?? 0;
					return out;
				};
			}
			if (prop === 'prepare') {
				return (sql: string) => {
					stats.sqls.push(sql);
					return wrap(target.prepare(sql));
				};
			}
			return typeof v === 'function' ? v.bind(target) : v;
		}
	}) as D1Database;
	return { stats, db: wrapped };
}

import type { D1Database } from "@cloudflare/workers-types"
import { Effect, Layer } from "effect"
import { Db, D1Failed } from "./db.ts"

/** `raw` is the D1 binding from `Cloudflare.D1.QueryDatabase`, already running in the Worker's context. */
export const layerD1 = (raw: Effect.Effect<D1Database>) => {
	const run = <A>(use: (d1: D1Database) => Promise<A>) =>
		raw.pipe(
			Effect.flatMap((d1) =>
				Effect.tryPromise({
					try: () => use(d1),
					catch: (error) => new D1Failed({ message: String(error) }),
				}),
			),
		)
	return Layer.succeed(Db, {
		query: (sql, params = []) =>
			run((d1) =>
				d1
					.prepare(sql)
					.bind(...params)
					.all(),
			).pipe(Effect.map((result) => result.results)),
		// D1 runs a batch as one transaction.
		batch: (statements) =>
			run((d1) => d1.batch(statements.map((s) => d1.prepare(s.sql).bind(...s.params)))).pipe(
				Effect.asVoid,
			),
	})
}

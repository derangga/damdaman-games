import { Context, Schema } from "effect"
import type { Effect } from "effect"

export class D1Failed extends Schema.TaggedError<D1Failed>()("D1Failed", {
	message: Schema.String,
}) {}

export type Params = ReadonlyArray<string | number | null>

/**
 * The one door to D1. Production runs it on the D1 binding (`db-d1.ts`); tests run it on SQLite
 * in memory. `query` returns the rows of a SELECT and `[]` for a write. Callers decode the rows.
 * `batch` runs writes that belong together as one transaction: all of them land or none do.
 */
export class Db extends Context.Service<
	Db,
	{
		readonly query: (
			sql: string,
			params?: Params,
		) => Effect.Effect<ReadonlyArray<unknown>, D1Failed>
		readonly batch: (
			statements: ReadonlyArray<{ readonly sql: string; readonly params: Params }>,
		) => Effect.Effect<void, D1Failed>
	}
>()("Db") {}

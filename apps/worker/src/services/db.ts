import { Context, Schema } from "effect"
import type { Effect } from "effect"

/**
 * A D1 call failed. `unique` is set when a UNIQUE constraint refused the write, and names it as D1 does:
 * `users.username`, or `accounts.provider, accounts.provider_user_id` for a composite key. Both adapters fill it with
 * `uniqueTarget`, so domain code never reads the message. It stays a `D1Failed` so a caller that does not care keeps
 * one error to handle.
 */
export class D1Failed extends Schema.TaggedError<D1Failed>()("D1Failed", {
	message: Schema.String,
	unique: Schema.optional(Schema.String),
}) {}

/** The adapters' one string match: SQLite says `UNIQUE constraint failed: <target>`, and D1 wraps it as `D1_ERROR: ...: SQLITE_CONSTRAINT`. */
export const uniqueTarget = (message: string): string | undefined =>
	/UNIQUE constraint failed: ([^:]+)/.exec(message)?.[1]?.trim()

/** The `D1Failed` for a failure's message, with `unique` set when it was a UNIQUE violation. */
export const d1Failed = (message: string) =>
	new D1Failed({ message, unique: uniqueTarget(message) })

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

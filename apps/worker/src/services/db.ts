import { Context, Schema } from "effect"
import type { Effect } from "effect"

/** `unique` names the refused UNIQUE constraint as D1 does, such as `users.username`. */
export class D1Failed extends Schema.TaggedError<D1Failed>()("D1Failed", {
	message: Schema.String,
	unique: Schema.optional(Schema.String),
}) {}

/** SQLite says `UNIQUE constraint failed: <target>`, and D1 wraps it as `D1_ERROR: ...: SQLITE_CONSTRAINT`. */
export const uniqueTarget = (message: string): string | undefined =>
	/UNIQUE constraint failed: ([^:]+)/.exec(message)?.[1]?.trim()

export const d1Failed = (message: string) =>
	new D1Failed({ message, unique: uniqueTarget(message) })

export type Params = ReadonlyArray<string | number | null>

/** `query` returns `[]` for a write. `batch` is one transaction: all of its writes land or none do. */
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

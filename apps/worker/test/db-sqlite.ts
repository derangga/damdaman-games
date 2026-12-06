import { Database } from "bun:sqlite"
import { readFileSync } from "node:fs"
import { Effect, Layer } from "effect"
import { D1Failed, Db } from "../src/services/db.ts"

const migration = readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8")

/** `Db` on SQLite in memory with the real migration. The first `failFirst` queries or batches fail like D1 would. */
export const memoryDb = (options: { failFirst?: number } = {}) => {
	const sqlite = new Database(":memory:")
	sqlite.run("PRAGMA foreign_keys = ON")
	sqlite.run(migration)
	let failures = options.failFirst ?? 0
	const attempt = <A>(run: () => A) =>
		Effect.try({
			try: () => {
				if (failures-- > 0) {
					throw new Error("D1 is down")
				}
				return run()
			},
			catch: (error) => new D1Failed({ message: String(error) }),
		})
	const layer = Layer.succeed(Db, {
		query: (sql, params = []) => attempt(() => sqlite.query(sql).all(...params)),
		// A SQLite transaction rolls back when a statement throws, like D1's batch.
		batch: (statements) =>
			attempt(
				sqlite.transaction(() => statements.forEach((s) => sqlite.query(s.sql).run(...s.params))),
			),
	})
	return {
		sqlite,
		layer,
		/** The next `count` queries or batches fail, from now on. */
		failNext: (count: number) => {
			failures = count
		},
	}
}

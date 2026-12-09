import { Database } from "bun:sqlite"
import { readdirSync, readFileSync } from "node:fs"
import { Effect, Layer } from "effect"
import { Db, d1Failed } from "../src/services/db.ts"

const migrations = new URL("../migrations/", import.meta.url)

/** Every migration in name order, so a new `000N_*.sql` is picked up without a change here. */
const migrationFiles = readdirSync(migrations)
	.filter((name) => name.endsWith(".sql"))
	.sort()
	.map((name) => readFileSync(new URL(name, migrations), "utf8"))

/** `Db` on SQLite in memory with the real migrations. The first `failFirst` queries or batches fail like D1 would. */
export const memoryDb = (options: { failFirst?: number } = {}) => {
	const sqlite = new Database(":memory:")
	sqlite.run("PRAGMA foreign_keys = ON")
	migrationFiles.forEach((migration) => sqlite.run(migration))
	let failures = options.failFirst ?? 0
	const attempt = <A>(run: () => A) =>
		Effect.try({
			try: () => {
				if (failures-- > 0) {
					throw new Error("D1 is down")
				}
				return run()
			},
			catch: (error) => d1Failed(String(error)),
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

import { expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { layerDb, Profiles } from "../src/services/profiles.ts"
import { memoryDb } from "./db-sqlite.ts"
import { alice, budi } from "./room-fakes.ts"

test("Profiles reads the users row, and shows a missing one as Deleted player", async () => {
	const db = memoryDb()
	db.sqlite.run(
		`INSERT INTO users (id, display_name, avatar_url, created_at) VALUES ('${alice}', 'Alice', 'https://example.com/a.png', 1)`,
	)
	const load = (id: typeof alice) =>
		Effect.runPromise(
			Profiles.use((profiles) => profiles.load(id)).pipe(
				Effect.provide(layerDb.pipe(Layer.provide(db.layer))),
			),
		)
	expect(await load(alice)).toEqual({ name: "Alice", avatarUrl: "https://example.com/a.png" })
	expect(await load(budi)).toEqual({ name: "Deleted player", avatarUrl: null })
})

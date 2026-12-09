import { expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import { Friends, layerDb } from "../src/services/friends.ts"
import { memoryDb } from "./db-sqlite.ts"
import { alice, budi, carol } from "./room-fakes.ts"

test("Friends.areFriends is true only for the state friends, in both directions", async () => {
	const db = memoryDb()
	for (const id of [alice, budi, carol]) {
		db.sqlite.run("INSERT INTO users (id, display_name, created_at) VALUES (?, 'p', 0)", [id])
	}
	db.sqlite.run(
		"INSERT INTO friendships VALUES (?, ?, 'friends', 0), (?, ?, 'friends', 0), (?, ?, 'outgoing', 0), (?, ?, 'incoming', 0)",
		[alice, budi, budi, alice, alice, carol, carol, alice],
	)
	const check = (a: typeof alice, b: typeof alice) =>
		Effect.runPromise(
			Friends.use((friends) => friends.areFriends(a, b)).pipe(
				Effect.provide(layerDb.pipe(Layer.provide(db.layer))),
			),
		)
	expect(await check(alice, budi)).toBe(true)
	expect(await check(budi, alice)).toBe(true)
	// A pending request is not a friendship, and nobody is their own friend.
	expect(await check(alice, carol)).toBe(false)
	expect(await check(carol, alice)).toBe(false)
	expect(await check(alice, alice)).toBe(false)
})

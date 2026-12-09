import { describe, expect, test } from "bun:test"
import { Username } from "@damdaman/protocol"
import { Effect, Exit, Layer, Schema } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import { createUserWithSession, fillUsername, insertUserWithUsername } from "../src/domain/auth.ts"
import { localPart, usernameBase, withSuffix } from "../src/domain/username.ts"
import { D1Failed, Db } from "../src/services/db.ts"
import { memoryDb } from "./db-sqlite.ts"

describe("Username", () => {
	test.each(["abc", "a_1", "x".repeat(20), "john_doe_99"])("%s is valid", (name) => {
		expect(Schema.is(Username)(name)).toBe(true)
	})
	test.each(["ab", "x".repeat(21), "John", "jo hn", "jöhn", "john.doe", ""])(
		"%s is not",
		(name) => {
			expect(Schema.is(Username)(name)).toBe(false)
		},
	)
})

describe("usernameBase", () => {
	test("lowercases and drops everything outside a-z, 0-9 and _", () => {
		expect(usernameBase("John.Doe+tag")).toBe("johndoetag")
		expect(usernameBase("Alice Smith")).toBe("alicesmith")
		expect(usernameBase("Kit_9")).toBe("kit_9")
	})
	test("a result shorter than 3 characters is player", () => {
		expect(usernameBase("")).toBe("player")
		expect(usernameBase("ab")).toBe("player")
		expect(usernameBase("日本語")).toBe("player")
		expect(usernameBase("a.b")).toBe("player")
		expect(usernameBase("abc")).toBe("abc")
	})
	test("cuts to 20 characters", () => {
		expect(usernameBase("a".repeat(30))).toBe("a".repeat(20))
	})
	test("every output is a Username", () => {
		for (const source of ["", "x", "John.Doe", "ÀÉÎ", "a".repeat(50), "__", "名前 name"]) {
			expect(Schema.is(Username)(usernameBase(source))).toBe(true)
		}
	})
})

describe("withSuffix", () => {
	test("the first try is the base, then 2, 3 and so on", () => {
		expect(withSuffix("john", 1)).toBe("john")
		expect(withSuffix("john", 2)).toBe("john2")
		expect(withSuffix("john", 3)).toBe("john3")
		expect(withSuffix("john", 12)).toBe("john12")
	})
	test("a suffixed name still fits 20 characters", () => {
		const base = "a".repeat(20)
		expect(withSuffix(base, 2)).toBe(`${"a".repeat(19)}2`)
		expect(withSuffix(base, 10)).toBe(`${"a".repeat(18)}10`)
		for (const n of [1, 2, 9, 10, 50]) {
			expect(Schema.is(Username)(withSuffix(base, n))).toBe(true)
		}
	})
})

describe("localPart", () => {
	test("is what comes before the last @", () => {
		expect(localPart("john.doe@example.com")).toBe("john.doe")
		expect(localPart('"a@b"@example.com')).toBe('"a@b"')
		expect(localPart("nobody")).toBe("nobody")
	})
})

const run = <A, E>(app: ReturnType<typeof memoryDb>, effect: Effect.Effect<A, E, any>) =>
	Effect.runPromise(
		effect.pipe(
			Effect.provide(app.layer),
			Effect.provide(SecureRandom.layerWebCrypto),
			Effect.provide(Digest.layerWebCrypto),
		) as Effect.Effect<A, E>,
	)

const usernames = (app: ReturnType<typeof memoryDb>) =>
	(
		app.sqlite.query("SELECT username FROM users ORDER BY rowid").all() as Array<{
			username: string | null
		}>
	).map((row) => row.username)

describe("the Db adapter", () => {
	test("a UNIQUE violation says which constraint, and any other failure says none", async () => {
		const app = memoryDb()
		const insert = (id: string, username: string) =>
			Effect.gen(function* () {
				const db = yield* Db
				return yield* db.batch([
					{
						sql: "INSERT INTO users (id, display_name, username, created_at) VALUES (?, 'x', ?, 0)",
						params: [id, username],
					},
				])
			})
		await run(app, insert("a", "taken"))
		const clash = await run(app, Effect.flip(insert("b", "taken")))
		expect(clash.unique).toBe("users.username")
		const key = await run(app, Effect.flip(insert("a", "other")))
		expect(key.unique).toBe("users.id")
		app.failNext(1)
		const down = await run(app, Effect.flip(insert("c", "free")))
		expect(down.unique).toBeUndefined()
	})
})

describe("createUserWithSession", () => {
	test("makes the username from the dev name, with a suffix for the next one", async () => {
		const app = memoryDb()
		await run(app, createUserWithSession("Alice Smith"))
		await run(app, createUserWithSession("alice smith"))
		await run(app, createUserWithSession("Alice.Smith!"))
		expect(usernames(app)).toEqual(["alicesmith", "alicesmith2", "alicesmith3"])
	})

	test("a clash writes no orphan session", async () => {
		const app = memoryDb()
		await run(app, createUserWithSession("john"))
		await run(app, createUserWithSession("john"))
		const n = (table: string) =>
			(app.sqlite.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n
		expect([n("users"), n("sessions")]).toEqual([2, 2])
	})
})

describe("insertUserWithUsername", () => {
	test("five users who want player get player to player5, then random 4 to 6 digit suffixes", async () => {
		const app = memoryDb()
		// A short local part falls back to `player`, so every such sign-up wants the same base.
		for (let n = 0; n < 7; n++) {
			await run(app, createUserWithSession("ab"))
		}
		const names = usernames(app)
		expect(names.slice(0, 5)).toEqual(["player", "player2", "player3", "player4", "player5"])
		for (const name of names.slice(5)) {
			expect(name).toMatch(/^player\d{4,6}$/)
			expect(Schema.is(Username)(name)).toBe(true)
		}
		expect(new Set(names).size).toBe(7)
	})

	test("a random suffix on a 20 character base is trimmed to fit 20", async () => {
		const app = memoryDb()
		const base = "a".repeat(20)
		for (let n = 0; n < 7; n++) {
			await run(app, createUserWithSession(base))
		}
		for (const name of usernames(app)) {
			expect(Schema.is(Username)(name)).toBe(true)
		}
		expect(usernames(app)[6]).toMatch(/^a{14,16}\d{4,6}$/)
	})

	test("gives up with a defect after 20 clashes, and never walks 50 round trips", async () => {
		let calls = 0
		const clashing = Layer.succeed(Db, {
			query: () => Effect.succeed([]),
			batch: () => {
				calls++
				return Effect.fail(new D1Failed({ message: "clash", unique: "users.username" }))
			},
		})
		const exit = await Effect.runPromiseExit(
			insertUserWithUsername("john", () => []).pipe(Effect.provide(clashing)),
		)
		if (!Exit.isFailure(exit)) {
			throw new Error("Expected a failure")
		}
		expect(exit.cause.reasons.map((reason) => reason._tag)).toEqual(["Die"])
		expect(calls).toBe(20)
	})
})

describe("fillUsername", () => {
	test("fills a NULL, retries on a clash and never touches a name already set", async () => {
		const app = memoryDb()
		for (const [id, username] of [
			["u1", "john"],
			["u2", null],
			["u3", "keep"],
		] as const) {
			app.sqlite.run(
				"INSERT INTO users (id, display_name, username, created_at) VALUES (?, 'x', ?, 0)",
				[id, username],
			)
		}
		const id = (n: string) => n as never
		await run(app, fillUsername(id("u2"), "John"))
		await run(app, fillUsername(id("u3"), "john"))
		expect(usernames(app)).toEqual(["john", "john2", "keep"])
	})
})

import { describe, expect, test } from "bun:test"
import { ServerMsg } from "@damdaman/protocol"
import type { Title, UserId } from "@damdaman/protocol"
import { Layer } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import * as HttpRouter from "effect/http/HttpRouter"
import { layerRoutes } from "../src/http/routes.ts"
import { memoryDb } from "./db-sqlite.ts"
import { fakeSearchLimiter, fakeSocketLimiter } from "./rate-limit-fakes.ts"
import { alice, budi, fakeRoomNs, messages, roomHarness } from "./room-fakes.ts"
import { fakeUserNs } from "./user-fakes.ts"

const origin = "http://localhost:5173"

type Played = {
	readonly outcome?: "win" | "loss" | "draw" | "aborted"
	readonly turns?: number
	readonly reason?: string
	readonly preset?: string
	readonly opponent?: number
}

const setup = () => {
	const db = memoryDb()
	const users = fakeUserNs()
	const routes = layerRoutes({
		devAuth: true,
		localDev: true,
		sessionCookieSecure: false,
		appOrigin: origin,
	}).pipe(
		HttpRouter.provideRequest(
			Layer.mergeAll(
				db.layer,
				fakeRoomNs().layer,
				users.layer,
				fakeSocketLimiter().layer,
				fakeSearchLimiter().layer,
				SecureRandom.layerWebCrypto,
				Digest.layerWebCrypto,
			),
		),
	)
	const { handler } = HttpRouter.toWebHandler(routes, { disableLogger: true })
	const call = (
		method: string,
		path: string,
		cookie: string | null,
		body?: Readonly<Record<string, string | null>>,
		from: string = origin,
	) => {
		const headers = new Headers({ "content-type": "application/json", origin: from })
		if (cookie !== null) {
			headers.set("cookie", cookie)
		}
		return handler(
			new Request(`http://localhost${path}`, {
				method,
				headers,
				body: body === undefined ? null : JSON.stringify(body),
			}),
		)
	}
	const signIn = async (name: string) => {
		const response = await call("POST", "/auth/dev", null, { name })
		const { userId } = (await response.json()) as { userId: UserId }
		return { userId, cookie: response.headers.get("set-cookie")!.split(";")[0]! }
	}
	let games = 0
	/** Saves matches for the user, oldest first. Each opponent is a real user row. */
	const play = (userId: UserId, matches: ReadonlyArray<Played>) =>
		matches.forEach((match) => {
			const at = games++
			const room = `rm_${String(at).padStart(5, "0")}`
			const opponent = `us_opponent${match.opponent ?? at}`
			const outcome = match.outcome ?? "win"
			const theirs = { win: "loss", loss: "win", draw: "draw", aborted: "aborted" }[outcome]
			db.sqlite.run(
				"INSERT OR IGNORE INTO users (id, display_name, created_at) VALUES (?, 'o', 0)",
				[opponent],
			)
			db.sqlite.run(
				`INSERT INTO matches (room_id, mode, preset, rules, first_seat, result, winner_seat, reason, turns, started_at, ended_at)
				VALUES (?, 16, ?, '{}', 'A', ?, NULL, ?, ?, 0, ?)`,
				[
					room,
					match.preset ?? "klasik",
					outcome === "loss" ? "win" : outcome,
					match.reason ?? "resign",
					match.turns ?? 20,
					at,
				],
			)
			const row =
				"INSERT INTO match_players (room_id, user_id, seat, outcome, ended_at) VALUES (?, ?, ?, ?, ?)"
			db.sqlite.run(row, [room, userId, "A", outcome, at])
			db.sqlite.run(row, [room, opponent, "B", theirs, at])
		})
	const titles = async (cookie: string) =>
		(await (await call("GET", "/api/titles", cookie)).json()) as {
			unlocked: ReadonlyArray<{ title: Title; unlockedAt: number }>
			wearing: Title | null
		}
	const unlocked = async (cookie: string) =>
		(await titles(cookie)).unlocked.map(({ title }) => title).sort()
	return { db, users, call, signIn, play, titles, unlocked }
}

const times = (count: number, match: Played = {}) => Array.from({ length: count }, () => match)

describe("the titles a history unlocks", () => {
	const cases: ReadonlyArray<readonly [string, ReadonlyArray<Played>, ReadonlyArray<Title>]> = [
		["nothing played", [], []],
		// The loss keeps the ten-in-a-row title out of these cases.
		["9 different players", [...times(9), { outcome: "loss" }], []],
		["10 different players", [...times(10), { outcome: "loss" }], ["jago"]],
		["10 wins over one player", [...times(10, { opponent: 1 }), { outcome: "loss" }], []],
		["50 different players", [...times(50), { outcome: "loss" }], ["jago", "pendekar"]],
		[
			"100 wins over one player",
			[...times(100, { opponent: 1 }), { outcome: "loss" }],
			["senopati"],
		],
		[
			"500 wins over one player",
			[...times(500, { opponent: 1 }), { outcome: "loss" }],
			["mahapatih", "senopati"],
		],
		[
			"1000 wins over one player",
			[...times(1000, { opponent: 1 }), { outcome: "loss" }],
			["cakrawarti", "mahapatih", "senopati"],
		],
		["a win with no moves left", [{ reason: "no_moves" }], ["juru-kunci"]],
		["a win in 9 turns", [{ reason: "no_moves", turns: 9 }], []],
		[
			"a win under each ruleset",
			[{ preset: "klasik" }, { preset: "wajib-makan" }, { preset: "raja-terbang" }],
			["tiga-jurus"],
		],
		[
			"custom rules are not a ruleset",
			[{ preset: "klasik" }, { preset: "wajib-makan" }, { preset: "custom" }],
			[],
		],
		["10 wins in a row", times(10, { opponent: 1 }), ["kebal"]],
		[
			"a cancelled match does not break the row",
			[...times(5, { opponent: 1 }), { outcome: "aborted" }, ...times(5, { opponent: 1 })],
			["kebal"],
		],
		[
			"a draw breaks the row",
			[...times(5, { opponent: 1 }), { outcome: "draw" }, ...times(5, { opponent: 1 })],
			[],
		],
	]
	for (const [name, matches, expected] of cases) {
		test(name, async () => {
			const app = setup()
			const { userId, cookie } = await app.signIn("alice")
			app.play(userId, matches)
			expect(await app.unlocked(cookie)).toEqual([...expected])
		})
	}

	test("a deleted opponent counts as a win, but not as a different player", async () => {
		const app = setup()
		const { userId, cookie } = await app.signIn("alice")
		app.play(userId, [...times(9), { reason: "no_moves", opponent: 99 }, { outcome: "loss" }])
		app.db.sqlite.run("DELETE FROM users WHERE id = 'us_opponent99'")
		expect(await app.unlocked(cookie)).toEqual(["juru-kunci"])
	})

	test("a title keeps its first time, and later losses do not take it away", async () => {
		const app = setup()
		const { userId, cookie } = await app.signIn("alice")
		app.play(userId, times(10, { opponent: 1 }))
		const first = await app.titles(cookie)
		app.play(userId, times(10, { outcome: "loss" }))
		expect(await app.titles(cookie)).toEqual(first)
	})
})

describe("POST /api/titles/computer", () => {
	test("unlocks the title of the level once", async () => {
		const app = setup()
		const { cookie } = await app.signIn("alice")
		const beat = async () =>
			(await app.call("POST", "/api/titles/computer", cookie, { level: "hard" })).json()
		expect(await beat()).toEqual({ unlocked: ["rahwana"] })
		expect(await beat()).toEqual({ unlocked: [] })
		expect(await app.unlocked(cookie)).toEqual(["rahwana"])
	})

	test("needs a session, a known level and our own Origin", async () => {
		const app = setup()
		const { cookie } = await app.signIn("alice")
		const path = "/api/titles/computer"
		expect((await app.call("POST", path, null, { level: "hard" })).status).toBe(401)
		expect((await app.call("POST", path, cookie, { level: "god" })).status).toBe(400)
		expect(
			(await app.call("POST", path, cookie, { level: "hard" }, "https://evil.example")).status,
		).toBe(403)
		expect(await app.unlocked(cookie)).toEqual([])
	})
})

describe("PUT /api/me/title", () => {
	test("wears an earned title, shows it in /api/me, and tells the User object", async () => {
		const app = setup()
		const { userId, cookie } = await app.signIn("alice")
		await app.call("POST", "/api/titles/computer", cookie, { level: "easy" })
		expect((await app.call("PUT", "/api/me/title", cookie, { title: "tuyul" })).status).toBe(204)
		expect(await (await app.call("GET", "/api/me", cookie)).json()).toMatchObject({
			title: "tuyul",
		})
		expect((await app.titles(cookie)).wearing).toBe("tuyul")
		const copied = () => app.users.calls.filter(({ method }) => method === "setProfile").at(-1)
		expect(copied()).toEqual({
			method: "setProfile",
			userId,
			args: [{ name: "alice", avatarUrl: null, title: "tuyul" }],
		})

		expect((await app.call("PUT", "/api/me/title", cookie, { title: null })).status).toBe(204)
		expect((await app.titles(cookie)).wearing).toBeNull()
		expect(copied()?.args).toEqual([{ name: "alice", avatarUrl: null }])
	})

	test("a title the player has not earned is 403, and nothing changes", async () => {
		const app = setup()
		const other = await app.signIn("budi")
		await app.call("POST", "/api/titles/computer", other.cookie, { level: "hard" })
		const { cookie } = await app.signIn("alice")
		expect((await app.call("PUT", "/api/me/title", cookie, { title: "rahwana" })).status).toBe(403)
		expect((await app.titles(cookie)).wearing).toBeNull()
	})

	test("another Origin is refused", async () => {
		const app = setup()
		const { cookie } = await app.signIn("alice")
		const response = await app.call(
			"PUT",
			"/api/me/title",
			cookie,
			{ title: null },
			"https://evil.example",
		)
		expect(response.status).toBe(403)
	})
})

describe("the titles routes when something is missing", () => {
	const routes = [
		["GET", "/api/titles", undefined],
		["POST", "/api/titles/computer", { level: "easy" }],
		["PUT", "/api/me/title", { title: null }],
	] as const
	for (const [method, path, body] of routes) {
		test(`${method} ${path} is 401 with no session and 503 while D1 is down`, async () => {
			const app = setup()
			const { cookie } = await app.signIn("alice")
			expect((await app.call(method, path, null, body)).status).toBe(401)
			// The session still loads: only what the titles need is gone.
			app.db.sqlite.run("ALTER TABLE achievements RENAME TO gone")
			expect((await app.call(method, path, cookie, body)).status).toBe(503)
		})
	}
})

describe("room:titles", () => {
	/** B needs one more win for ten in a row, and A lets the clock run out after `turns` turns. */
	const finish = async (options: { turns: number; failD1?: number }) => {
		const h = roomHarness({ failD1: options.failD1 })
		h.d1.sqlite.run("INSERT INTO users (id, display_name, created_at) VALUES ('us_x', 'x', 0)")
		for (let i = 0; i < 9; i++) {
			h.d1.sqlite.run(
				`INSERT INTO matches (room_id, mode, preset, rules, first_seat, result, winner_seat, reason, turns, started_at, ended_at)
				VALUES (?, 16, 'klasik', '{}', 'A', 'win', 'B', 'resign', 20, 0, ?)`,
				[`rm_${i}`, i],
			)
			h.d1.sqlite.run(
				"INSERT INTO match_players (room_id, user_id, seat, outcome, ended_at) VALUES (?, ?, 'B', 'win', ?)",
				[`rm_${i}`, budi, i],
			)
		}
		const room = await h.build()
		await room.init()
		const a = await room.connect(alice)
		const b = await room.connect(budi)
		h.sqlite.run("UPDATE state SET game = json_set(game, '$.ply', ?)", [options.turns])
		await h.clock.advance(60_000)
		await room.alarm()
		return { h, room, a, b }
	}
	const told = (socket: Parameters<typeof messages>[0]) =>
		messages(socket)
			.filter(ServerMsg.guards["room:titles"])
			.map(({ unlocked }) => unlocked)

	test("tells the winner alone what the match unlocked", async () => {
		const { a, b } = await finish({ turns: 10 })
		expect(told(b)).toEqual([["kebal"]])
		expect(told(a)).toEqual([])
	})

	test("a win that is too short unlocks nothing and says nothing", async () => {
		const { b } = await finish({ turns: 9 })
		expect(told(b)).toEqual([])
	})

	test("a save that fails first still tells the winner once it lands", async () => {
		const { h, room, b } = await finish({ turns: 10, failD1: 1 })
		expect(told(b)).toEqual([])
		await h.clock.advance(60_000)
		await room.alarm()
		expect(told(b)).toEqual([["kebal"]])
	})
})

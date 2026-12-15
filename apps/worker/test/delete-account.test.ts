import { describe, expect, test } from "bun:test"
import { Api } from "@damdaman/protocol"
import type { MatchSummary, RoomId, UserId } from "@damdaman/protocol"
import { Effect, Layer } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import * as HttpRouter from "effect/http/HttpRouter"
import { InMatch } from "../src/domain/user-status.ts"
import { layerRoutes } from "../src/http/routes.ts"
import { History, layerHistoryDb } from "../src/services/history.ts"
import { RpcFailed } from "../src/services/room-ns.ts"
import { UserNs } from "../src/services/user-ns.ts"
import { memoryDb } from "./db-sqlite.ts"
import { fakeSearchLimiter, fakeSocketLimiter } from "./rate-limit-fakes.ts"
import { fakeRoomNs, setup as klasik } from "./room-fakes.ts"
import { bodyOf } from "./wire.ts"

const origin = "http://localhost:5173"
const roomId = `rm_${"a".repeat(26)}` as RoomId
const gone = `us_${"g".repeat(26)}` as UserId

type CloseResult = Effect.Effect<void, RpcFailed | InMatch>
type Step = (userId: UserId, attempt: number) => CloseResult

/**
 * The Worker's routes over a User namespace whose `checkClosable` and `closeAccount` are the test's. Each call is
 * logged with the number of sessions and users rows the user had at that moment, to prove the order of the steps.
 */
const app = (steps: { check?: Step; close?: Step } = {}) => {
	const db = memoryDb()
	const calls: Array<{
		method: string
		userId: UserId
		sessions: number
		user: number
	}> = []
	const never = Effect.die("not used")
	const count = (table: "sessions" | "users", column: "user_id" | "id", userId: UserId) =>
		(
			db.sqlite.query(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?`).get(userId) as {
				n: number
			}
		).n
	const call = (method: "checkClosable" | "closeAccount", step: Step | undefined, userId: UserId) =>
		Effect.suspend(() => {
			const attempt = calls.filter((one) => one.method === method).length + 1
			calls.push({
				method,
				userId,
				sessions: count("sessions", "user_id", userId),
				user: count("users", "id", userId),
			})
			return step?.(userId, attempt) ?? Effect.void
		})
	const users = Layer.succeed(UserNs, {
		fetch: () => never,
		claim: () => never,
		unclaim: () => never,
		notifyMatch: () => never,
		moveRoom: () => never,
		release: () => never,
		setProfile: () => never,
		deliverInvite: () => never,
		acceptInvite: () => never,
		declineInvite: () => never,
		closeInvite: () => never,
		checkClosable: (userId) => call("checkClosable", steps.check, userId),
		friendsChanged: () => never,
		presence: () => never,
		closeAccount: (userId) => call("closeAccount", steps.close, userId),
	})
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
				users,
				fakeSocketLimiter().layer,
				fakeSearchLimiter().layer,
				SecureRandom.layerWebCrypto,
				Digest.layerWebCrypto,
			),
		),
	)
	const { handler } = HttpRouter.toWebHandler(routes, { disableLogger: true })
	const signIn = async (name = "Budi") => {
		const response = await handler(
			new Request("http://localhost/auth/dev", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ name }),
			}),
		)
		const { userId } = (await response.json()) as { userId: UserId }
		return {
			userId,
			cookie: response.headers.get("set-cookie")!.split(";")[0]!,
		}
	}
	const remove = (headers: Record<string, string>) =>
		handler(new Request("http://localhost/api/me", { method: "DELETE", headers }))
	const get = (path: string, cookie: string) =>
		handler(new Request(`http://localhost${path}`, { headers: { cookie } }))
	const rows = (
		table: "users" | "accounts" | "sessions" | "match_players" | "matches" | "ratings",
	) =>
		(
			db.sqlite.query(`SELECT COUNT(*) AS n FROM ${table}`).get() as {
				n: number
			}
		).n
	const save = (summary: MatchSummary) =>
		Effect.runPromise(
			History.use((history) => history.save(summary)).pipe(
				Effect.provide(layerHistoryDb.pipe(Layer.provide(db.layer))),
			),
		)
	return { db, calls, signIn, remove, get, rows, save }
}

const summary = (a: UserId, b: UserId): MatchSummary => ({
	roomId,
	setup: klasik,
	seats: { A: a, B: b },
	firstSeat: "A",
	result: { kind: "win", winner: "A", reason: "resign" },
	turns: 12,
	startedAt: 1000,
	endedAt: 2000,
})

describe("DELETE /api/me", () => {
	test("204 expires the cookie and removes the user's rows, in the order check, sessions, close, user", async () => {
		const world = app()
		const { userId, cookie } = await world.signIn()
		const other = await world.signIn("Sekar")
		world.db.sqlite.run(
			"INSERT INTO accounts (provider, provider_user_id, user_id, email, created_at) VALUES ('google', 'g1', ?, 'b@example.com', 0)",
			[userId],
		)
		// A second browser of the same player.
		world.db.sqlite.run(
			"INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES ('second', ?, 9999999999999, 0)",
			[userId],
		)
		await world.save(summary(userId, other.userId))
		world.db.sqlite.run("INSERT INTO ratings VALUES (?, 4, 'Fun', 0)", [userId])
		world.db.sqlite.run("INSERT INTO ratings VALUES (?, 5, NULL, 0)", [other.userId])

		const response = await world.remove({ origin, cookie })
		expect(response.status).toBe(204)
		expect(response.headers.get("set-cookie")).toMatch(/^session=;.*(Max-Age=0|Expires=)/)
		expect(world.calls).toEqual([
			{ method: "checkClosable", userId, sessions: 2, user: 1 },
			{ method: "closeAccount", userId, sessions: 0, user: 1 },
			// The sweep after the delete.
			{ method: "closeAccount", userId, sessions: 0, user: 0 },
		])
		const left = (table: string) =>
			world.db.sqlite.query(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ?`).get(userId)
		expect(left("sessions")).toEqual({ n: 0 })
		expect(left("accounts")).toEqual({ n: 0 })
		expect(left("match_players")).toEqual({ n: 0 })
		expect(left("ratings")).toEqual({ n: 0 })
		expect(
			world.db.sqlite.query("SELECT COUNT(*) AS n FROM users WHERE id = ?").get(userId),
		).toEqual({ n: 0 })
		// The other player and the match stay.
		expect(world.rows("users")).toBe(1)
		expect(world.rows("sessions")).toBe(1)
		expect(world.rows("matches")).toBe(1)
		expect(world.rows("match_players")).toBe(1)
		expect(world.rows("ratings")).toBe(1)
		expect((await world.get("/api/me", cookie)).status).toBe(401)
	})

	test("both rows of every friendship and request of the user go, and the rest stay", async () => {
		const world = app()
		const leaver = await world.signIn("Budi")
		const friend = await world.signIn("Sekar")
		const asked = await world.signIn("Dewi")
		const askedBy = await world.signIn("Ayu")
		const bystander = await world.signIn("Rina")
		const insert = (user: UserId, other: UserId, state: string) =>
			world.db.sqlite.run("INSERT INTO friendships VALUES (?, ?, ?, 0)", [user, other, state])
		const pair = (a: UserId, b: UserId, mine: string, theirs: string) => {
			insert(a, b, mine)
			insert(b, a, theirs)
		}
		pair(leaver.userId, friend.userId, "friends", "friends")
		pair(leaver.userId, asked.userId, "outgoing", "incoming")
		pair(askedBy.userId, leaver.userId, "outgoing", "incoming")
		pair(friend.userId, bystander.userId, "friends", "friends")

		expect((await world.remove({ origin, cookie: leaver.cookie })).status).toBe(204)

		const count = (where: string, ...params: Array<UserId>) =>
			world.db.sqlite.query(`SELECT COUNT(*) AS n FROM friendships WHERE ${where}`).get(...params)
		expect(count("user_id = ? OR friend_id = ?", leaver.userId, leaver.userId)).toEqual({ n: 0 })
		// The two rows between the other pair stay.
		expect(count("1 = 1")).toEqual({ n: 2 })
	})

	test("the opponent's History still lists the match, with no opponent, and their totals do not change", async () => {
		const world = app()
		const leaver = await world.signIn("Budi")
		const stayer = await world.signIn("Sekar")
		await world.save(summary(leaver.userId, stayer.userId))
		const history = async () =>
			(await (await world.get("/api/history", stayer.cookie)).json()) as {
				matches: Array<{ roomId: string; opponent: { name: string } | null }>
				totals: unknown
			}
		const before = await history()
		expect(before.matches[0]?.opponent?.name).toBe("Budi")

		expect((await world.remove({ origin, cookie: leaver.cookie })).status).toBe(204)

		const after = await history()
		expect(after.matches).toHaveLength(1)
		expect(after.matches[0]).toMatchObject({ roomId, opponent: null })
		expect(after.totals).toEqual(before.totals)
		expect(after.totals).toEqual({ win: 0, loss: 1, draw: 0 })
	})

	test("InMatch is 409, and the sessions and the user stay, so the player is still signed in", async () => {
		const world = app({ check: () => new InMatch({ current: "in_match" }) })
		const { cookie } = await world.signIn()
		const response = await world.remove({ origin, cookie })
		expect(response.status).toBe(409)
		expect(await response.json()).toEqual(bodyOf(Api.InMatch, new Api.InMatch()))
		expect(response.headers.get("set-cookie")).toBeNull()
		expect(world.rows("sessions")).toBe(1)
		expect(world.rows("users")).toBe(1)
		expect(world.calls.map((one) => one.method)).toEqual(["checkClosable"])
		expect((await world.get("/api/me", cookie)).status).toBe(200)
	})

	test("403 for another Origin and for none, 401 with no session, and nothing is called or deleted", async () => {
		const world = app()
		const { cookie } = await world.signIn()
		const evil = await world.remove({ origin: "https://evil.example", cookie })
		expect(evil.status).toBe(403)
		expect(await evil.json()).toEqual(bodyOf(Api.BadOrigin, new Api.BadOrigin()))
		expect((await world.remove({ cookie })).status).toBe(403)
		const anonymous = await world.remove({ origin })
		expect(anonymous.status).toBe(401)
		expect(await anonymous.json()).toEqual(bodyOf(Api.NotSignedIn, new Api.NotSignedIn()))
		expect(world.calls).toEqual([])
		expect(world.rows("sessions")).toBe(1)
		expect(world.rows("users")).toBe(1)
	})

	test("closeAccount that fails after its retries is 503: the sessions are gone, the account stays", async () => {
		const world = app({
			close: (userId) => new RpcFailed({ target: userId, message: "no answer" }),
		})
		const { cookie } = await world.signIn()
		const response = await world.remove({ origin, cookie })
		expect(response.status).toBe(503)
		expect(await response.json()).toEqual(bodyOf(Api.UserUnavailable, new Api.UserUnavailable()))
		// This browser is signed out even though the deletion did not finish.
		expect(response.headers.get("set-cookie")).toMatch(/^session=;/)
		expect(world.rows("sessions")).toBe(0)
		expect(world.rows("users")).toBe(1)
		expect(world.calls.filter((one) => one.method === "closeAccount")).toHaveLength(3)
	})

	test("closeAccount that answers InMatch is 409: the player is signed out and keeps the account", async () => {
		const world = app({ close: () => new InMatch({ current: "in_match" }) })
		const { cookie } = await world.signIn()
		const response = await world.remove({ origin, cookie })
		expect(response.status).toBe(409)
		expect(world.rows("sessions")).toBe(0)
		expect(world.rows("users")).toBe(1)
	})

	test("a sweep that fails is only logged: 204 and the account is deleted", async () => {
		const world = app({
			close: (userId, attempt) =>
				attempt === 1 ? Effect.void : new RpcFailed({ target: userId, message: "no answer" }),
		})
		const { cookie } = await world.signIn()
		expect((await world.remove({ origin, cookie })).status).toBe(204)
		expect(world.rows("users")).toBe(0)
		expect(world.calls.filter((one) => one.method === "closeAccount")).toHaveLength(4)
	})

	test("a D1 failure is tried once more, and the second try runs every step again", async () => {
		// The middleware's session lookup is a D1 query too, so the failure is armed inside the first call.
		const world = app({
			check: (_, attempt) => Effect.sync(() => attempt === 1 && world.db.failNext(1)),
		})
		const { cookie } = await world.signIn()
		const response = await world.remove({ origin, cookie })
		expect(response.status).toBe(204)
		expect(world.calls.filter((one) => one.method === "checkClosable")).toHaveLength(2)
		expect(world.rows("users")).toBe(0)
	})

	test("D1 that fails beyond the retry is 503 and the account stays", async () => {
		const world = app({
			check: (_, attempt) => Effect.sync(() => attempt === 1 && world.db.failNext(2)),
		})
		const { cookie } = await world.signIn()
		const response = await world.remove({ origin, cookie })
		expect(response.status).toBe(503)
		expect(await response.json()).toEqual(bodyOf(Api.D1Failed, new Api.D1Failed()))
		expect(world.rows("users")).toBe(1)
		expect(world.calls.filter((one) => one.method === "closeAccount")).toHaveLength(0)
	})
})

describe("History.save for a deleted player", () => {
	test("saves the match and the other player's row, and a second save changes nothing", async () => {
		const world = app()
		const { userId } = await world.signIn()
		await world.save(summary(gone, userId))
		await world.save(summary(gone, userId))
		expect(world.rows("matches")).toBe(1)
		expect(world.db.sqlite.query("SELECT user_id, seat FROM match_players").all()).toEqual([
			{ user_id: userId, seat: "B" },
		])
	})
})

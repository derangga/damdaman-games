import { describe, expect, test } from "bun:test"
import { Api } from "@damdaman/protocol"
import type { UserId } from "@damdaman/protocol"
import { Effect, Layer } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import * as HttpRouter from "effect/http/HttpRouter"
import {
	acceptRequest,
	acceptStatements,
	MAX_FRIENDS,
	MAX_OUTGOING,
} from "../src/domain/friends.ts"
import { layerRoutes } from "../src/http/routes.ts"
import { memoryDb } from "./db-sqlite.ts"
import { fakeSearchLimiter, fakeSocketLimiter } from "./rate-limit-fakes.ts"
import { fakeRoomNs } from "./room-fakes.ts"
import { fakeUserNs } from "./user-fakes.ts"
import { bodyOf } from "./wire.ts"

const origin = "http://localhost:5173"
const unknown = `us_${"z".repeat(26)}` as UserId

type Player = { readonly userId: UserId; readonly cookie: string }

const defaultHeaders = (method: string): Record<string, string> =>
	method === "GET" ? {} : { origin }

const setup = (options: { allow?: number; notifyFails?: number } = {}) => {
	const db = memoryDb()
	const limiter = fakeSearchLimiter({ allow: options.allow })
	/** What `presence` answers for each user, set by a test after the sign-ins. */
	const presence: Record<string, Api.PresenceInfo | "fail" | "die" | "hang"> = {}
	const users = fakeUserNs({ failFirst: options.notifyFails, presence })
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
				limiter.layer,
				SecureRandom.layerWebCrypto,
				Digest.layerWebCrypto,
			),
		),
	)
	const { handler } = HttpRouter.toWebHandler(routes, { disableLogger: true })
	const signIn = async (name: string): Promise<Player> => {
		const response = await handler(
			new Request("http://localhost/auth/dev", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ name }),
			}),
		)
		const { userId } = (await response.json()) as { userId: UserId }
		return { userId, cookie: response.headers.get("set-cookie")!.split(";")[0]! }
	}
	const call = (
		who: Player | null,
		method: string,
		path: string,
		extra: { body?: unknown; headers?: Record<string, string> } = {},
	) => {
		// `headers` replaces the Origin, so `{}` is a request with none.
		const headers: Record<string, string> = { ...(extra.headers ?? defaultHeaders(method)) }
		if (extra.body !== undefined) {
			headers["content-type"] = "application/json"
		}
		if (who !== null) {
			headers.cookie = who.cookie
		}
		return handler(
			new Request(`http://localhost${path}`, {
				method,
				headers,
				body: extra.body === undefined ? undefined : JSON.stringify(extra.body),
			}),
		)
	}
	const send = (who: Player | null, to: UserId, headers?: Record<string, string>) =>
		call(who, "POST", "/api/friends/requests", { body: { userId: to }, headers })
	const accept = (who: Player | null, from: UserId, headers?: Record<string, string>) =>
		call(who, "POST", `/api/friends/requests/${from}/accept`, { headers })
	const decline = (who: Player | null, other: UserId, headers?: Record<string, string>) =>
		call(who, "DELETE", `/api/friends/requests/${other}`, { headers })
	const remove = (who: Player | null, other: UserId, headers?: Record<string, string>) =>
		call(who, "DELETE", `/api/friends/${other}`, { headers })
	const stats = (who: Player | null, other: UserId) =>
		call(who, "GET", `/api/friends/${other}/stats`)
	type Card = { userId: string; name: string; username: string; avatarUrl: string | null }
	type Friend = Card & { presence: string; invitable: boolean }
	const list = async (who: Player) =>
		(await (await call(who, "GET", "/api/friends")).json()) as {
			friends: Array<Friend>
			incoming: Array<Card>
			outgoing: Array<Card>
		}
	const ids = (cards: Array<Card>) => cards.map((card) => card.userId)
	/** The state of both rows of a pair, as `[mine, theirs]`. */
	const states = (a: UserId, b: UserId) => {
		const one = (from: UserId, to: UserId) =>
			(
				db.sqlite
					.query("SELECT state FROM friendships WHERE user_id = ? AND friend_id = ?")
					.get(from, to) as { state: string } | null
			)?.state ?? null
		return [one(a, b), one(b, a)]
	}
	const befriend = async (a: Player, b: Player) => {
		await send(a, b.userId)
		await accept(b, a.userId)
	}
	let rooms = 0
	/** A finished match with the outcome of each player. */
	const play = (a: UserId, b: UserId, outcomes: readonly [string, string]) => {
		const roomId = `rm_${String(rooms++).padStart(26, "0")}`
		db.sqlite.run(
			`INSERT INTO matches (room_id, mode, preset, rules, first_seat, result, turns, started_at, ended_at)
			VALUES (?, 16, 'klasik', '{}', 'A', ?, 5, 1, 2)`,
			[roomId, outcomes.includes("aborted") ? "aborted" : "draw"],
		)
		const players = [
			[a, "A", outcomes[0]],
			[b, "B", outcomes[1]],
		] as const
		players.forEach(([user, seat, outcome]) =>
			db.sqlite.run(
				"INSERT INTO match_players (room_id, user_id, seat, outcome, ended_at) VALUES (?, ?, ?, ?, 2)",
				[roomId, user, seat, outcome],
			),
		)
	}
	/** `count` more users with a pending or accepted row against `who`, written straight into D1. */
	const fill = (who: UserId, count: number, state: "outgoing" | "friends") => {
		for (let i = 0; i < count; i++) {
			const other = `us_${state[0]}${String(i).padStart(25, "0")}`
			db.sqlite.run(
				"INSERT INTO users (id, display_name, avatar_url, username, created_at) VALUES (?, ?, NULL, ?, 0)",
				[other, `Filler ${i}`, `${state}_${i}`],
			)
			db.sqlite.run("INSERT INTO friendships VALUES (?, ?, ?, 0), (?, ?, ?, 0)", [
				who,
				other,
				state,
				other,
				who,
				state === "outgoing" ? "incoming" : "friends",
			])
		}
	}
	return {
		db,
		limiter,
		users,
		presence,
		signIn,
		call,
		send,
		accept,
		decline,
		remove,
		stats,
		list,
		ids,
		states,
		befriend,
		play,
		fill,
	}
}

const notified = (app: ReturnType<typeof setup>) =>
	app.users.calls.filter((one) => one.method === "friendsChanged").map((one) => one.userId)

describe("POST /api/friends/requests", () => {
	test("writes both rows, answers 204 and lists the request on both sides", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		const response = await app.send(alice, budi.userId)
		expect(response.status).toBe(204)
		expect(app.states(alice.userId, budi.userId)).toEqual(["outgoing", "incoming"])
		const mine = await app.list(alice)
		expect(app.ids(mine.outgoing)).toEqual([budi.userId])
		expect(mine.outgoing[0]).toEqual({
			userId: budi.userId,
			name: "budi",
			username: "budi",
			avatarUrl: null,
		})
		expect(app.ids((await app.list(budi)).incoming)).toEqual([alice.userId])
	})

	test("tells the other player, and only the other player", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		await app.send(alice, budi.userId)
		expect(notified(app)).toEqual([budi.userId])
	})

	test("a request that is already sent is a 204 no-op: no second row, no notice, no cap", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		await app.send(alice, budi.userId)
		app.fill(alice.userId, MAX_OUTGOING - 1, "outgoing")
		expect((await app.send(alice, budi.userId)).status).toBe(204)
		expect(notified(app)).toEqual([budi.userId])
		expect(app.states(alice.userId, budi.userId)).toEqual(["outgoing", "incoming"])
	})

	test("when they already asked you, it accepts instead, and tells them", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		await app.send(budi, alice.userId)
		expect((await app.send(alice, budi.userId)).status).toBe(204)
		expect(app.states(alice.userId, budi.userId)).toEqual(["friends", "friends"])
		expect(notified(app)).toEqual([alice.userId, budi.userId])
		expect(app.ids((await app.list(alice)).friends)).toEqual([budi.userId])
		expect(app.ids((await app.list(budi)).friends)).toEqual([alice.userId])
	})

	test("friends already is AlreadyFriends 409", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		await app.befriend(alice, budi)
		const response = await app.send(alice, budi.userId)
		expect(response.status).toBe(409)
		expect(await response.json()).toEqual(bodyOf(Api.AlreadyFriends, new Api.AlreadyFriends()))
	})

	test("yourself and a user with no row are NotFound 404, and nothing is written", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		for (const target of [alice.userId, unknown]) {
			const response = await app.send(alice, target)
			expect(response.status).toBe(404)
			expect(await response.json()).toEqual(bodyOf(Api.NotFound, new Api.NotFound()))
		}
		expect(app.db.sqlite.query("SELECT COUNT(*) AS n FROM friendships").get()).toEqual({ n: 0 })
		expect(notified(app)).toEqual([])
	})

	test("a sender with 50 outgoing requests is FriendLimit 409", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		app.fill(alice.userId, MAX_OUTGOING - 1, "outgoing")
		expect((await app.send(alice, budi.userId)).status).toBe(204)
		const chris = await app.signIn("chris")
		const response = await app.send(alice, chris.userId)
		expect(response.status).toBe(409)
		expect(await response.json()).toEqual(bodyOf(Api.FriendLimit, new Api.FriendLimit()))
		expect(app.states(alice.userId, chris.userId)).toEqual([null, null])
	})

	test("a sender with 200 friends is FriendLimit 409", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		app.fill(alice.userId, MAX_FRIENDS, "friends")
		const response = await app.send(alice, budi.userId)
		expect(response.status).toBe(409)
		expect(await response.json()).toEqual(bodyOf(Api.FriendLimit, new Api.FriendLimit()))
	})

	test("the mutual accept checks the friend caps too", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		await app.send(budi, alice.userId)
		app.fill(budi.userId, MAX_FRIENDS, "friends")
		const response = await app.send(alice, budi.userId)
		expect(response.status).toBe(409)
		expect(app.states(alice.userId, budi.userId)).toEqual(["incoming", "outgoing"])
	})

	test("the limit counts each send, for each user, and over it is RateLimited 429", async () => {
		const app = setup({ allow: 2 })
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		expect((await app.send(alice, budi.userId)).status).toBe(204)
		expect((await app.send(alice, budi.userId)).status).toBe(204)
		const response = await app.send(alice, budi.userId)
		expect(response.status).toBe(429)
		expect(await response.json()).toEqual(bodyOf(Api.RateLimited, new Api.RateLimited()))
		expect(app.limiter.keys).toEqual([alice.userId, alice.userId, alice.userId])
	})

	test("only the send route counts against the limit", async () => {
		const app = setup({ allow: 0 })
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		expect((await app.list(alice)).friends).toEqual([])
		expect((await app.accept(alice, budi.userId)).status).toBe(404)
		expect((await app.decline(alice, budi.userId)).status).toBe(204)
		expect((await app.remove(alice, budi.userId)).status).toBe(204)
		expect(app.limiter.keys).toEqual([])
	})

	test("a payload that is not a UserId is 400", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		for (const body of [{}, { userId: "nope" }, { userId: 5 }]) {
			expect((await app.call(alice, "POST", "/api/friends/requests", { body })).status).toBe(400)
		}
	})
})

describe("POST /api/friends/requests/:userId/accept", () => {
	test("turns both rows into friends, answers 204 and tells the requester", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		await app.send(alice, budi.userId)
		expect((await app.accept(budi, alice.userId)).status).toBe(204)
		expect(app.states(alice.userId, budi.userId)).toEqual(["friends", "friends"])
		expect(notified(app)).toEqual([budi.userId, alice.userId])
	})

	test("NotFound 404 when they sent no request, and for the sender of the request", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		expect((await app.accept(budi, alice.userId)).status).toBe(404)
		await app.send(alice, budi.userId)
		const response = await app.accept(alice, budi.userId)
		expect(response.status).toBe(404)
		expect(await response.json()).toEqual(bodyOf(Api.NotFound, new Api.NotFound()))
		expect(app.states(alice.userId, budi.userId)).toEqual(["outgoing", "incoming"])
	})

	test("a full friend list on either side is FriendLimit 409", async () => {
		for (const full of ["me", "them"] as const) {
			const app = setup()
			const alice = await app.signIn("alice")
			const budi = await app.signIn("budi")
			await app.send(alice, budi.userId)
			app.fill(full === "me" ? budi.userId : alice.userId, MAX_FRIENDS, "friends")
			const response = await app.accept(budi, alice.userId)
			expect(response.status).toBe(409)
			expect(await response.json()).toEqual(bodyOf(Api.FriendLimit, new Api.FriendLimit()))
			expect(app.states(alice.userId, budi.userId)).toEqual(["outgoing", "incoming"])
		}
	})

	test("a stale accept cannot make friends of a pair that was cancelled and asked again the other way", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		await app.send(alice, budi.userId)
		await app.decline(alice, budi.userId)
		await app.send(budi, alice.userId)
		// Budi now has the outgoing row, and Alice has the incoming one.
		expect(app.states(alice.userId, budi.userId)).toEqual(["incoming", "outgoing"])
		const exit = await Effect.runPromiseExit(
			acceptRequest(budi.userId, alice.userId).pipe(Effect.provide(app.db.layer)),
		)
		expect(exit._tag).toBe("Failure")
		expect(JSON.stringify(exit)).toContain("NotFound")
		// The check is not atomic with the batch, so the statements hold on their own: they change nothing in this state.
		for (const statement of acceptStatements(budi.userId, alice.userId)) {
			app.db.sqlite.run(statement.sql, [...statement.params])
		}
		expect(app.states(alice.userId, budi.userId)).toEqual(["incoming", "outgoing"])
		// And in the right state they change both rows.
		for (const statement of acceptStatements(alice.userId, budi.userId)) {
			app.db.sqlite.run(statement.sql, [...statement.params])
		}
		expect(app.states(alice.userId, budi.userId)).toEqual(["friends", "friends"])
	})

	test("accepting a friend again is NotFound, and changes nothing", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		await app.befriend(alice, budi)
		expect((await app.accept(budi, alice.userId)).status).toBe(404)
		expect(app.states(alice.userId, budi.userId)).toEqual(["friends", "friends"])
	})
})

describe("DELETE /api/friends/requests/:userId", () => {
	test("the receiver declines and the sender cancels: both rows go, and the other is told", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		await app.send(alice, budi.userId)
		expect((await app.decline(budi, alice.userId)).status).toBe(204)
		expect(app.states(alice.userId, budi.userId)).toEqual([null, null])
		await app.send(alice, budi.userId)
		expect((await app.decline(alice, budi.userId)).status).toBe(204)
		expect(app.states(alice.userId, budi.userId)).toEqual([null, null])
		expect(notified(app)).toEqual([budi.userId, alice.userId, budi.userId, budi.userId])
	})

	test("with no request it is a 204 and tells nobody", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		expect((await app.decline(alice, unknown)).status).toBe(204)
		expect(notified(app)).toEqual([])
	})

	test("a friend stays", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		await app.befriend(alice, budi)
		expect((await app.decline(alice, budi.userId)).status).toBe(204)
		expect(app.states(alice.userId, budi.userId)).toEqual(["friends", "friends"])
	})
})

describe("DELETE /api/friends/:userId", () => {
	test("removes both rows, answers 204 and tells the other", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		await app.befriend(alice, budi)
		expect((await app.remove(alice, budi.userId)).status).toBe(204)
		expect(app.states(alice.userId, budi.userId)).toEqual([null, null])
		expect(await app.list(budi)).toEqual({ friends: [], incoming: [], outgoing: [] })
		expect(notified(app).at(-1)).toBe(budi.userId)
	})

	test("they can add each other again", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		await app.befriend(alice, budi)
		await app.remove(budi, alice.userId)
		expect((await app.send(budi, alice.userId)).status).toBe(204)
		expect(app.states(alice.userId, budi.userId)).toEqual(["incoming", "outgoing"])
	})

	test("with no friend it is a 204 and tells nobody, and a pending request stays", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		expect((await app.remove(alice, unknown)).status).toBe(204)
		await app.send(alice, budi.userId)
		expect((await app.remove(alice, budi.userId)).status).toBe(204)
		expect((await app.remove(budi, alice.userId)).status).toBe(204)
		expect(app.states(alice.userId, budi.userId)).toEqual(["outgoing", "incoming"])
		expect(notified(app)).toEqual([budi.userId])
	})
})

describe("GET /api/friends", () => {
	test("lists the friends, the requests got and the requests sent, by name", async () => {
		const app = setup()
		const me = await app.signIn("me")
		const zed = await app.signIn("zed")
		const amy = await app.signIn("amy")
		const incoming = await app.signIn("inc")
		const outgoing = await app.signIn("out")
		await app.befriend(me, zed)
		await app.befriend(me, amy)
		await app.send(incoming, me.userId)
		await app.send(me, outgoing.userId)
		const lists = await app.list(me)
		expect(app.ids(lists.friends)).toEqual([amy.userId, zed.userId])
		expect(app.ids(lists.incoming)).toEqual([incoming.userId])
		expect(app.ids(lists.outgoing)).toEqual([outgoing.userId])
	})

	test("each friend carries the presence their User object answers, and the requests carry none", async () => {
		const app = setup()
		const me = await app.signIn("me")
		const amy = await app.signIn("amy")
		const zed = await app.signIn("zed")
		const incoming = await app.signIn("inc")
		await app.befriend(me, amy)
		await app.befriend(me, zed)
		await app.send(incoming, me.userId)
		app.presence[amy.userId] = { presence: "online", invitable: true }
		app.presence[zed.userId] = { presence: "in_match", invitable: false }
		const lists = await app.list(me)
		expect(lists.friends).toMatchObject([
			{ userId: amy.userId, presence: "online", invitable: true },
			{ userId: zed.userId, presence: "in_match", invitable: false },
		])
		expect(lists.incoming[0]).not.toHaveProperty("presence")
		const asked = app.users.calls.filter((one) => one.method === "presence")
		expect(asked.map((one) => one.userId).sort()).toEqual([amy.userId, zed.userId].sort())
	})

	test("a failing presence call shows that friend offline, and the others keep theirs", async () => {
		const app = setup()
		const me = await app.signIn("me")
		const amy = await app.signIn("amy")
		const bo = await app.signIn("bo")
		const zed = await app.signIn("zed")
		for (const friend of [amy, bo, zed]) {
			await app.befriend(me, friend)
		}
		app.presence[amy.userId] = { presence: "online", invitable: true }
		app.presence[bo.userId] = "fail"
		app.presence[zed.userId] = { presence: "in_match", invitable: false }
		const response = await app.call(me, "GET", "/api/friends")
		expect(response.status).toBe(200)
		expect(((await response.json()) as Awaited<ReturnType<typeof app.list>>).friends).toMatchObject(
			[
				{ userId: amy.userId, presence: "online", invitable: true },
				{ userId: bo.userId, presence: "offline", invitable: false },
				{ userId: zed.userId, presence: "in_match", invitable: false },
			],
		)
	})

	test("a presence call that dies, or hangs past the timeout, shows that friend offline and the list still answers", async () => {
		const app = setup()
		const me = await app.signIn("me")
		const amy = await app.signIn("amy")
		const bo = await app.signIn("bo")
		const cy = await app.signIn("cy")
		const zed = await app.signIn("zed")
		for (const friend of [amy, bo, cy, zed]) {
			await app.befriend(me, friend)
		}
		app.presence[amy.userId] = { presence: "online", invitable: true }
		app.presence[bo.userId] = "die"
		app.presence[cy.userId] = "hang"
		app.presence[zed.userId] = { presence: "in_match", invitable: false }
		const started = Date.now()
		const response = await app.call(me, "GET", "/api/friends")
		expect(response.status).toBe(200)
		// The hung call waits for the 2 s timeout, and the others do not wait for it.
		expect(Date.now() - started).toBeLessThan(4000)
		expect(((await response.json()) as Awaited<ReturnType<typeof app.list>>).friends).toMatchObject(
			[
				{ userId: amy.userId, presence: "online", invitable: true },
				{ userId: bo.userId, presence: "offline", invitable: false },
				{ userId: cy.userId, presence: "offline", invitable: false },
				{ userId: zed.userId, presence: "in_match", invitable: false },
			],
		)
	})

	test("leaves out a user who has no username", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		await app.send(budi, alice.userId)
		app.db.sqlite.run("UPDATE users SET username = NULL WHERE id = ?", [budi.userId])
		expect((await app.list(alice)).incoming).toEqual([])
	})

	test("401 with no session, and a D1 failure is retried once then 503", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		expect((await app.call(null, "GET", "/api/friends")).status).toBe(401)
		app.db.failNext(1)
		expect((await app.call(alice, "GET", "/api/friends")).status).toBe(200)
		app.db.failNext(4)
		expect((await app.call(alice, "GET", "/api/friends")).status).toBe(503)
	})
})

describe("GET /api/friends/:userId/stats", () => {
	test("counts the friend's record and the caller's record against them, aborted matches left out", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		const chris = await app.signIn("chris")
		await app.befriend(alice, budi)
		// Alice and Budi: Alice wins two, loses one, draws one, and one match is aborted.
		app.play(alice.userId, budi.userId, ["win", "loss"])
		app.play(alice.userId, budi.userId, ["win", "loss"])
		app.play(budi.userId, alice.userId, ["win", "loss"])
		app.play(alice.userId, budi.userId, ["draw", "draw"])
		app.play(alice.userId, budi.userId, ["aborted", "aborted"])
		// Budi against someone else counts in his record only.
		app.play(budi.userId, chris.userId, ["win", "loss"])
		app.play(budi.userId, chris.userId, ["aborted", "aborted"])
		const response = await app.stats(alice, budi.userId)
		expect(response.status).toBe(200)
		expect(await response.json()).toEqual({
			overall: { win: 2, loss: 2, draw: 1 },
			headToHead: { win: 2, loss: 1, draw: 1 },
			title: null,
		})
		expect(await (await app.stats(budi, alice.userId)).json()).toEqual({
			overall: { win: 2, loss: 1, draw: 1 },
			headToHead: { win: 1, loss: 2, draw: 1 },
			title: null,
		})
	})

	test("two friends with no matches have zeros", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		await app.befriend(alice, budi)
		const zeros = { win: 0, loss: 0, draw: 0 }
		expect(await (await app.stats(alice, budi.userId)).json()).toEqual({
			overall: zeros,
			headToHead: zeros,
			title: null,
		})
	})

	test("NotFriends 403 for a stranger, a pending request and an unknown user", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		const chris = await app.signIn("chris")
		await app.send(alice, budi.userId)
		for (const target of [budi.userId, chris.userId, unknown]) {
			const response = await app.stats(alice, target)
			expect(response.status).toBe(403)
			expect(await response.json()).toEqual(bodyOf(Api.NotFriends, new Api.NotFriends()))
		}
	})

	test("401 with no session", async () => {
		const app = setup()
		expect((await app.stats(null, unknown)).status).toBe(401)
	})
})

describe("Origin and session", () => {
	test("every route that changes friendships is BadOrigin 403 for another Origin or none, and writes nothing", async () => {
		const app = setup()
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		await app.send(budi, alice.userId)
		const before = notified(app).length
		const bad: ReadonlyArray<Record<string, string>> = [{ origin: "https://evil.example" }, {}]
		for (const headers of bad) {
			const sent = [
				await app.send(alice, budi.userId, headers),
				await app.accept(alice, budi.userId, headers),
				await app.decline(alice, budi.userId, headers),
				await app.remove(alice, budi.userId, headers),
			]
			for (const response of sent) {
				expect(response.status).toBe(403)
				expect(await response.json()).toEqual(bodyOf(Api.BadOrigin, new Api.BadOrigin()))
			}
		}
		expect(app.states(alice.userId, budi.userId)).toEqual(["incoming", "outgoing"])
		expect(notified(app).length).toBe(before)
		// Only the send that set the test up was counted.
		expect(app.limiter.keys).toEqual([budi.userId])
	})

	test("401 with no session, for every route that changes friendships", async () => {
		const app = setup()
		const sent = [
			await app.send(null, unknown),
			await app.accept(null, unknown),
			await app.decline(null, unknown),
			await app.remove(null, unknown),
		]
		for (const response of sent) {
			expect(response.status).toBe(401)
		}
	})
})

describe("friends:changed", () => {
	test("a User object that does not answer is retried, then logged: the write still answers 204", async () => {
		const app = setup({ notifyFails: 100 })
		const alice = await app.signIn("alice")
		const budi = await app.signIn("budi")
		const response = await app.send(alice, budi.userId)
		expect(response.status).toBe(204)
		expect(app.states(alice.userId, budi.userId)).toEqual(["outgoing", "incoming"])
		// The first call and two retries.
		expect(notified(app)).toEqual([budi.userId, budi.userId, budi.userId])
		expect((await app.accept(budi, alice.userId)).status).toBe(204)
		expect(app.states(alice.userId, budi.userId)).toEqual(["friends", "friends"])
	})
})

import { describe, expect, test } from "bun:test"
import { Api, HISTORY_PAGE_SIZE, HistoryCursor, HistoryPage } from "@damdaman/protocol"
import type { HistoryOutcome, RoomId, UserId } from "@damdaman/protocol"
import { Layer, Schema } from "effect"
import { Digest, SecureRandom } from "effect/crypto"
import * as HttpRouter from "effect/http/HttpRouter"
import { layerRoutes } from "../src/http/routes.ts"
import { memoryDb } from "./db-sqlite.ts"
import { fakeRoomNs } from "./room-fakes.ts"
import { fakeSearchLimiter, fakeSocketLimiter } from "./rate-limit-fakes.ts"
import { fakeUserNs } from "./user-fakes.ts"
import { bodyOf } from "./wire.ts"

const opponent = `us_${"b".repeat(26)}` as UserId
const stranger = `us_${"c".repeat(26)}` as UserId
const letter = (n: number) => String.fromCharCode(97 + n)
const roomOf = (n: number) =>
	`rm_${"a".repeat(24)}${letter(Math.floor(n / 26))}${letter(n % 26)}` as RoomId

const setup = () => {
	const db = memoryDb()
	const routes = layerRoutes({
		devAuth: true,
		localDev: true,
		sessionCookieSecure: false,
		appOrigin: "http://localhost:5173",
	}).pipe(
		HttpRouter.provideRequest(
			Layer.mergeAll(
				db.layer,
				fakeRoomNs().layer,
				fakeUserNs().layer,
				fakeSocketLimiter().layer,
				fakeSearchLimiter().layer,
				SecureRandom.layerWebCrypto,
				Digest.layerWebCrypto,
			),
		),
	)
	const { handler } = HttpRouter.toWebHandler(routes, { disableLogger: true })
	const signIn = async () => {
		const response = await handler(
			new Request("http://localhost/auth/dev", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ name: "Budi" }),
			}),
		)
		const { userId } = (await response.json()) as { userId: UserId }
		return { userId, cookie: response.headers.get("set-cookie")!.split(";")[0]! }
	}
	const get = (cookie: string | null, cursor?: string, outcome?: string) => {
		const query = new URLSearchParams()
		if (outcome !== undefined) {
			query.set("outcome", outcome)
		}
		if (cursor !== undefined) {
			query.set("cursor", cursor)
		}
		return handler(
			new Request(`http://localhost/api/history?${query.toString()}`, {
				headers: cookie === null ? {} : { cookie },
			}),
		)
	}
	const page = async (cookie: string, cursor?: HistoryCursor, outcome?: string) =>
		Schema.decodeUnknownSync(HistoryPage)(
			await (
				await get(
					cookie,
					cursor === undefined ? undefined : Schema.encodeSync(HistoryCursor)(cursor),
					outcome,
				)
			).json(),
		)
	/**
	 * A finished match of `userId` against `other`, who has the other seat. `outcome` is the user's: by default every
	 * fifth match is aborted and the rest are wins.
	 */
	const addMatch = (
		n: number,
		endedAt: number,
		userId: UserId,
		other: UserId,
		outcome: HistoryOutcome = n % 5 === 0 ? "aborted" : "win",
	) => {
		const result = outcome === "aborted" || outcome === "draw" ? outcome : "win"
		const reason = { win: "resign", loss: "resign", draw: "agreed", aborted: null }[outcome]
		const winner = { win: "A", loss: "B", draw: null, aborted: null }[outcome]
		db.sqlite.run(
			`INSERT INTO matches (room_id, mode, preset, rules, first_seat, result, winner_seat, reason, turns, started_at, ended_at)
			VALUES (?, 16, 'klasik', '{}', 'A', ?, ?, ?, 12, ?, ?)`,
			[roomOf(n), result, winner, reason, endedAt - 5, endedAt],
		)
		const against = { win: "loss", loss: "win", draw: "draw", aborted: "aborted" }[outcome]
		db.sqlite.run(
			"INSERT INTO match_players (room_id, user_id, seat, outcome, ended_at) VALUES (?, ?, 'A', ?, ?)",
			[roomOf(n), userId, outcome, endedAt],
		)
		db.sqlite.run(
			"INSERT INTO match_players (room_id, user_id, seat, outcome, ended_at) VALUES (?, ?, 'B', ?, ?)",
			[roomOf(n), other, against, endedAt],
		)
	}
	const addUser = (id: UserId, name: string) =>
		db.sqlite.run(
			"INSERT INTO users (id, display_name, avatar_url, created_at) VALUES (?, ?, NULL, 0)",
			[id, name],
		)
	return { db, get, page, signIn, addMatch, addUser }
}

describe("GET /api/history", () => {
	test("45 matches come in pages of 20, 20 and 5 with no duplicate or gap, ties on ended_at included", async () => {
		const app = setup()
		const { userId, cookie } = await app.signIn()
		app.addUser(opponent, "Sekar")
		app.addUser(stranger, "Raka")
		// Three matches share each ended_at, so a page boundary (20) cuts through a tie.
		for (let n = 0; n < 45; n++) {
			app.addMatch(n, 1000 + Math.floor(n / 3), userId, opponent)
		}
		// Someone else's matches never show.
		app.addMatch(45, 5000, stranger, opponent)

		const first = await app.page(cookie)
		expect(first.matches).toHaveLength(HISTORY_PAGE_SIZE)
		expect(first.nextCursor).toEqual([first.matches[19]!.endedAt, ".", first.matches[19]!.roomId])
		const second = await app.page(cookie, first.nextCursor!)
		expect(second.matches).toHaveLength(20)
		expect(second.nextCursor).not.toBeNull()
		const third = await app.page(cookie, second.nextCursor!)
		expect(third.matches).toHaveLength(5)
		expect(third.nextCursor).toBeNull()

		const all = [...first.matches, ...second.matches, ...third.matches]
		const endedAt = (n: number) => 1000 + Math.floor(n / 3)
		const expected = Array.from({ length: 45 }, (_, n) => n)
			.sort((a, b) => endedAt(b) - endedAt(a) || (roomOf(b) < roomOf(a) ? -1 : 1))
			.map(roomOf)
		expect(all.map((entry) => entry.roomId)).toEqual(expected)
		expect(new Set(all.map((entry) => entry.roomId)).size).toBe(45)
	})

	test("an entry carries the match, the seat, the outcome and the opponent's card", async () => {
		const app = setup()
		const { userId, cookie } = await app.signIn()
		app.addUser(opponent, "Sekar")
		app.addMatch(1, 2000, userId, opponent)
		app.addMatch(5, 1000, userId, opponent)
		const { matches, nextCursor } = await app.page(cookie)
		expect(nextCursor).toBeNull()
		expect(matches[0]).toEqual({
			roomId: roomOf(1),
			mode: 16,
			preset: "klasik",
			seat: "A",
			outcome: "win",
			reason: "resign",
			opponent: { userId: opponent, name: "Sekar", avatarUrl: null, connected: false },
			turns: 12,
			startedAt: 1995,
			endedAt: 2000,
		})
		expect(matches[1]).toMatchObject({ outcome: "aborted", reason: null })
	})

	test("a deleted opponent is null and the match stays", async () => {
		const app = setup()
		const { userId, cookie } = await app.signIn()
		app.addUser(opponent, "Sekar")
		app.addMatch(1, 2000, userId, opponent)
		app.db.sqlite.run("DELETE FROM users WHERE id = ?", [opponent])
		const { matches } = await app.page(cookie)
		expect(matches).toHaveLength(1)
		expect(matches[0]!.opponent).toBeNull()
	})

	test("a player with no matches gets an empty last page", async () => {
		const app = setup()
		const { cookie } = await app.signIn()
		expect(await app.page(cookie)).toEqual({
			matches: [],
			nextCursor: null,
			totals: { win: 0, loss: 0, draw: 0 },
		})
	})

	test("exactly 20 matches are one last page, and exactly 40 are two", async () => {
		const app = setup()
		const { userId, cookie } = await app.signIn()
		app.addUser(opponent, "Sekar")
		for (let n = 0; n < 20; n++) {
			app.addMatch(n, 1000 + n, userId, opponent)
		}
		const only = await app.page(cookie)
		expect(only.matches).toHaveLength(20)
		expect(only.nextCursor).toBeNull()

		for (let n = 20; n < 40; n++) {
			app.addMatch(n, 1000 + n, userId, opponent)
		}
		const first = await app.page(cookie)
		expect(first.matches).toHaveLength(20)
		expect(first.nextCursor).toEqual([first.matches[19]!.endedAt, ".", first.matches[19]!.roomId])
		const second = await app.page(cookie, first.nextCursor!)
		expect(second.matches).toHaveLength(20)
		expect(second.nextCursor).toBeNull()
	})

	test("401 with no session, even when the cursor is bad too", async () => {
		const app = setup()
		const response = await app.get(null)
		expect(response.status).toBe(401)
		expect(await response.json()).toEqual(bodyOf(Api.NotSignedIn, new Api.NotSignedIn()))
		expect((await app.get("session=nope", "garbage")).status).toBe(401)
	})

	test("400 for a cursor that is not endedAt.roomId", async () => {
		const app = setup()
		const { cookie } = await app.signIn()
		for (const cursor of [
			"garbage",
			"12",
			"12.rm_short",
			`x.${roomOf(1)}`,
			`-1.${roomOf(1)}`,
			`1.5.${roomOf(1)}`,
		]) {
			expect((await app.get(cookie, cursor)).status).toBe(400)
		}
	})

	test("one D1 failure is retried once, and two in a row answer 503", async () => {
		const app = setup()
		const { cookie } = await app.signIn()
		app.db.failNext(1)
		expect((await app.get(cookie)).status).toBe(200)
		app.db.failNext(2)
		const response = await app.get(cookie)
		expect(response.status).toBe(503)
		expect(await response.json()).toEqual(bodyOf(Api.D1Failed, new Api.D1Failed()))
	})

	describe("outcome filter and totals", () => {
		/** 4 wins, 3 losses, 2 draws and 2 aborted matches of the player, oldest first; the opponent's side is the mirror. */
		const seed = (app: ReturnType<typeof setup>, userId: UserId) => {
			const outcomes: ReadonlyArray<HistoryOutcome> = [
				"win",
				"loss",
				"aborted",
				"draw",
				"win",
				"loss",
				"win",
				"aborted",
				"draw",
				"loss",
				"win",
			]
			outcomes.forEach((outcome, n) => app.addMatch(n, 1000 + n, userId, opponent, outcome))
			return outcomes
		}
		const totals = { win: 4, loss: 3, draw: 2 }

		test("each filter lists only that outcome, newest first, and no filter lists all with aborted", async () => {
			const app = setup()
			const { userId, cookie } = await app.signIn()
			app.addUser(opponent, "Sekar")
			const outcomes = seed(app, userId)
			expect((await app.page(cookie)).matches).toHaveLength(outcomes.length)
			for (const outcome of ["win", "loss", "draw"] as const) {
				const { matches } = await app.page(cookie, undefined, outcome)
				const expected = outcomes
					.map((o, n) => (o === outcome ? roomOf(n) : null))
					.filter((id) => id !== null)
					.reverse()
				expect(matches.map((entry) => entry.roomId)).toEqual(expected)
				expect(matches.every((entry) => entry.outcome === outcome)).toBe(true)
			}
		})

		test("totals count every match of the player, not the aborted ones, whatever the filter and the page", async () => {
			const app = setup()
			const { userId, cookie } = await app.signIn()
			app.addUser(opponent, "Sekar")
			app.addUser(stranger, "Raka")
			seed(app, userId)
			// Someone else's matches are not counted.
			app.addMatch(50, 5000, stranger, opponent, "win")
			expect((await app.page(cookie)).totals).toEqual(totals)
			for (const outcome of ["win", "loss", "draw"] as const) {
				expect((await app.page(cookie, undefined, outcome)).totals).toEqual(totals)
			}
		})

		test("totals are on later pages too, and count past the page size", async () => {
			const app = setup()
			const { userId, cookie } = await app.signIn()
			app.addUser(opponent, "Sekar")
			for (let n = 0; n < 45; n++) {
				app.addMatch(n, 1000 + n, userId, opponent, (["win", "loss", "draw"] as const)[n % 3])
			}
			const first = await app.page(cookie)
			const second = await app.page(cookie, first.nextCursor!)
			expect(first.totals).toEqual({ win: 15, loss: 15, draw: 15 })
			expect(second.totals).toEqual(first.totals)
		})

		test("the cursor pages inside a filter with no duplicate or gap, ties on ended_at included", async () => {
			const app = setup()
			const { userId, cookie } = await app.signIn()
			app.addUser(opponent, "Sekar")
			// Every second match is a loss, and three matches share each ended_at.
			const ended = (n: number) => 1000 + Math.floor(n / 3)
			for (let n = 0; n < 90; n++) {
				app.addMatch(n, ended(n), userId, opponent, n % 2 === 0 ? "win" : "loss")
			}
			const first = await app.page(cookie, undefined, "win")
			expect(first.matches).toHaveLength(HISTORY_PAGE_SIZE)
			const second = await app.page(cookie, first.nextCursor!, "win")
			expect(second.matches).toHaveLength(HISTORY_PAGE_SIZE)
			const third = await app.page(cookie, second.nextCursor!, "win")
			expect(third.matches).toHaveLength(5)
			expect(third.nextCursor).toBeNull()

			const all = [...first.matches, ...second.matches, ...third.matches]
			const expected = Array.from({ length: 90 }, (_, n) => n)
				.filter((n) => n % 2 === 0)
				.sort((a, b) => ended(b) - ended(a) || (roomOf(b) < roomOf(a) ? -1 : 1))
				.map(roomOf)
			expect(all.map((entry) => entry.roomId)).toEqual(expected)
			expect(all.every((entry) => entry.outcome === "win")).toBe(true)
		})

		test("a filter with no matches is an empty last page that still has the totals", async () => {
			const app = setup()
			const { userId, cookie } = await app.signIn()
			app.addUser(opponent, "Sekar")
			app.addMatch(1, 1000, userId, opponent, "win")
			expect(await app.page(cookie, undefined, "draw")).toEqual({
				matches: [],
				nextCursor: null,
				totals: { win: 1, loss: 0, draw: 0 },
			})
		})

		test("400 for an outcome that is not win, loss or draw, aborted included", async () => {
			const app = setup()
			const { cookie } = await app.signIn()
			for (const outcome of ["aborted", "won", "WIN", "", "all"]) {
				expect((await app.get(cookie, undefined, outcome)).status).toBe(400)
			}
		})

		test("401 with no session, even when the outcome is bad too", async () => {
			const app = setup()
			expect((await app.get(null, undefined, "nope")).status).toBe(401)
		})
	})
})

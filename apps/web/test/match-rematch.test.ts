import { describe, expect, test } from "bun:test"
import { canLeave, REMATCH_MS, rematchStatus } from "../src/match/rematch"
import type { Rematch } from "../src/match/store"

const NOW = 1_000_000
const open: Rematch = { ready: [], deadline: NOW + REMATCH_MS, closed: false }

describe("rematch status", () => {
	test("before the Room has said anything the zone is pending", () => {
		expect(rematchStatus({ ready: [], deadline: null, closed: false }, "A", "ended", NOW)).toEqual({
			kind: "pending",
		})
	})

	test("a fresh window is open with a full 15 s ring", () => {
		expect(rematchStatus(open, "A", "ended", NOW)).toEqual({
			kind: "open",
			opponentReady: false,
			ring: { seconds: 15, fraction: 1, warning: false },
		})
	})

	test("the ring counts down, and the last 5 seconds warn", () => {
		const status = rematchStatus(open, "A", "ended", NOW + 11_000)
		expect(status).toMatchObject({ kind: "open", ring: { seconds: 4, warning: true } })
	})

	test("the opponent's press shows as wanting a rematch, and this player's own as waiting", () => {
		expect(rematchStatus({ ...open, ready: ["B"] }, "A", "ended", NOW)).toMatchObject({
			kind: "open",
			opponentReady: true,
		})
		expect(rematchStatus({ ...open, ready: ["A"] }, "A", "ended", NOW)).toMatchObject({
			kind: "waiting",
		})
	})

	test("both ready is starting, even when the window has run out while the move is retried", () => {
		const both: Rematch = { ...open, ready: ["A", "B"] }
		expect(rematchStatus(both, "A", "ended", NOW)).toEqual({ kind: "starting" })
		expect(rematchStatus(both, "B", "ended", NOW + REMATCH_MS + 5000)).toEqual({ kind: "starting" })
	})

	test("a closed window wins over both seats ready: a new room that failed to start", () => {
		const both: Rematch = { ...open, ready: ["A", "B"] }
		expect(rematchStatus({ ...both, closed: true }, "A", "ended", NOW)).toEqual({ kind: "closed" })
		expect(rematchStatus(both, "A", "closed", NOW)).toEqual({ kind: "closed" })
	})

	test("Back to lobby is off only while the move is starting", () => {
		const both: Rematch = { ...open, ready: ["A", "B"] }
		expect(canLeave(rematchStatus(both, "A", "ended", NOW))).toBe(false)
		const others: Array<Rematch> = [open, { ...open, ready: ["A"] }, { ...open, closed: true }]
		for (const rematch of others) {
			expect(canLeave(rematchStatus(rematch, "A", "ended", NOW))).toBe(true)
		}
		expect(
			canLeave(rematchStatus({ ready: [], deadline: null, closed: false }, "A", "ended", NOW)),
		).toBe(true)
	})

	test("the white Back to lobby button has a variant of its own, with its style", async () => {
		const [tsx, css] = await Promise.all([
			Bun.file(new URL("../src/ui/Button.tsx", import.meta.url)).text(),
			Bun.file(new URL("../src/ui/button.css", import.meta.url)).text(),
		])
		expect(tsx).toContain('<Base variant="paper"')
		expect(css).toContain(".gb-paper")
	})

	test("the deadline passing, the Room saying closed, or a closed room closes the window", () => {
		expect(rematchStatus(open, "A", "ended", NOW + REMATCH_MS)).toEqual({ kind: "closed" })
		expect(rematchStatus({ ...open, closed: true }, "A", "ended", NOW)).toEqual({ kind: "closed" })
		expect(rematchStatus({ ready: [], deadline: null, closed: false }, "A", "closed", NOW)).toEqual(
			{
				kind: "closed",
			},
		)
		expect(rematchStatus({ ...open, ready: ["A"], closed: true }, "A", "ended", NOW)).toEqual({
			kind: "closed",
		})
	})
})

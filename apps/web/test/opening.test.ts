import { describe, expect, test } from "bun:test"
import type { RoomId } from "@damdaman/protocol"
import { renderToString } from "@solidjs/web"
import { openingStage, sceneDue, sceneMatches } from "../src/match/opening"
import { m } from "../src/paraglide/messages.js"
import { h } from "./render"
import { inLocale, LOCALES } from "./locale"

Object.defineProperty(globalThis, "window", {
	value: { location: { pathname: "/", search: "" } },
	configurable: true,
	writable: true,
})
const { Opening } = await import("../src/app/Opening")

const roomId = `rm_${"r".repeat(26)}` as RoomId
const otherRoom = `rm_${"o".repeat(26)}` as RoomId

describe("is a scene due", () => {
	test("a new match found from another page", () => {
		expect(sceneDue({ roomId }, { pathname: "/lobby", search: "" }, null)).toEqual({
			kind: "room",
			roomId,
		})
		expect(
			sceneDue({ roomId }, { pathname: "/match", search: "?vs=computer" }, null),
		).not.toBeNull()
	})

	test("the same room after a reload is not", () => {
		expect(sceneDue({ roomId }, { pathname: "/match", search: `?room=${roomId}` }, null)).toBeNull()
	})

	test("a reload in the lobby, during a match this tab was in, is not", () => {
		const lobby = { pathname: "/lobby", search: "" }
		expect(sceneDue({ roomId }, lobby, { roomId })).toBeNull()
		expect(sceneDue({ roomId }, lobby, { roomId: otherRoom })).not.toBeNull()
	})

	test("a rematch moves to a room that no scene was set for", () => {
		const scene = { kind: "room", roomId } as const
		expect(sceneMatches(scene, roomId, false)).toBe(true)
		expect(sceneMatches(scene, otherRoom, false)).toBe(false)
		expect(sceneMatches(null, roomId, false)).toBe(false)
		expect(sceneMatches({ kind: "computer" }, null, true)).toBe(true)
		expect(sceneMatches({ kind: "computer" }, roomId, false)).toBe(false)
	})
})

describe("the stage of the scene", () => {
	const base = {
		entered: true,
		over: false,
		phase: null,
		status: "playing",
		elsewhere: false,
	} as const

	test("enters first, then clashes and is done", () => {
		expect(openingStage({ ...base, entered: false })).toBe("enter")
		expect(openingStage(base)).toBe("clash")
		expect(openingStage({ ...base, over: true })).toBe("done")
	})

	test("the stones wait until both players are connected", () => {
		for (const phase of ["waiting-them", "waiting-you"] as const) {
			const waiting = { ...base, phase, status: "waiting" } as const
			expect(openingStage({ ...waiting, entered: false })).toBe("enter")
			expect(openingStage(waiting)).toBe("waiting")
		}
	})

	test("a match that will not start drops it at once", () => {
		for (const phase of ["requeue", "no-show", "no-show-friend", "cannot-connect"] as const) {
			expect(openingStage({ ...base, entered: false, phase, status: "closed" })).toBe("done")
		}
		expect(openingStage({ ...base, entered: false, elsewhere: true })).toBe("done")
		// The seat was refused: there is nothing to wait for.
		expect(openingStage({ ...base, status: null })).toBe("done")
	})

	test("the computer has no phase and clashes as soon as it has entered", () => {
		expect(openingStage({ ...base, phase: null })).toBe("clash")
	})
})

const view = (over: Partial<Parameters<typeof Opening>[0]>) =>
	renderToString(
		h(Opening, {
			stage: "clash",
			kind: "room",
			you: { name: "Bima", seat: "A", title: "pendekar" },
			opponent: { name: "Sari", seat: "B" },
			info: { first: "FIRST", setup: "SETUP" },
			missing: "them",
			seconds: 12,
			...over,
		}),
	)

describe("the opening overlay", () => {
	for (const locale of LOCALES) {
		test(`names both players and who moves first, in ${locale}`, () => {
			inLocale(locale, () => {
				for (const stage of ["enter", "clash"] as const) {
					const html = view({ stage })
					expect(html).toContain(m.opening_versus({ you: "Bima", opponent: "Sari" }))
					expect(html).toContain(`data-stage="${stage}"`)
					expect(html).toContain("FIRST")
					expect(html).toContain("Pendekar")
					expect(html.match(/role="status"/g)).toHaveLength(1)
				}
			})
		})

		test(`says who is missing while it waits, in ${locale}`, () => {
			inLocale(locale, () => {
				const them = view({ stage: "waiting" })
				expect(them).toContain(m.start_waiting_them({ name: "Sari" }))
				expect(them).toContain(m.start_seconds_left({ seconds: 12 }))
				expect(them).not.toContain(m.opening_versus({ you: "Bima", opponent: "Sari" }))
				expect(them).not.toContain("FIRST")
				expect(them.match(/role="status"/g)).toHaveLength(1)
				const you = view({ stage: "waiting", missing: "you" })
				expect(you).toContain(m.start_waiting_you())
				expect(you).toContain(m.start_waiting_you_sub())
			})
		})
	}

	test("the computer has a face and no title", () => {
		const html = view({
			kind: "computer",
			you: { name: "Bima", seat: "A" },
			opponent: { name: m.opening_computer_hard(), seat: "B", computer: "hard" },
		})
		expect(html).toContain(m.opening_computer_hard())
		expect(html).toContain("<svg")
		expect(html).not.toContain("opening-title")
	})
})

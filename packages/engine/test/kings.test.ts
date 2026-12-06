import { describe, expect, test } from "bun:test"
import { applyTurn, board, legalTurns } from "../src/index"
import type { GameState, Mode } from "../src/index"
import { has, id, path, position, reason, turnOf } from "./helpers"

const play = (state: GameState, ...p: Array<string>) => {
	const r = applyTurn(state, turnOf(state.turn, ...p))
	if (!r.ok) {
		throw new Error(`expected ok, got ${r.error.reason}`)
	}
	return r.value
}
/** Where a king on `from` can slide, sorted. */
const slidesFrom = (state: GameState, from: string) =>
	legalTurns(state)
		.filter((t) => t.path[0] === from && t.path.length === 2)
		.map((t) => t.path[1] ?? "")
		.sort((a, b) => a.localeCompare(b))

describe("Promotion", () => {
	test("apex: A promotes on 2,8 and B on 2,0", () => {
		const a = play(position({ A: ["2,7"], B: ["0,4"] }), "2,7", "2,8")
		expect(a.promoted).toBe(true)
		expect(a.state.board.get(id("2,8"))).toEqual({ seat: "A", king: true })
		const b = play(position({ A: ["0,4"], B: ["2,1"] }, {}, "B"), "2,1", "2,0")
		expect(b.promoted).toBe(true)
		expect(b.state.board.get(id("2,0"))?.king).toBe(true)
	})

	test("apex: other points on the far row do not promote", () => {
		const r = play(position({ A: ["1,7"], B: ["0,4"] }), "1,7", "0,8")
		expect(r.promoted).toBe(false)
		expect(r.state.board.get(id("0,8"))?.king).toBe(false)
	})

	test("apex: a jump that ends on the apex promotes", () => {
		const r = play(position({ A: ["2,6"], B: ["2,7"] }), "2,6", "2,8")
		expect(r.promoted).toBe(true)
		expect(r.captured).toEqual(path("2,7"))
	})

	test("farRow on the 16-stone board: y = 8 for A and y = 0 for B", () => {
		const opts = { mode: 16, promotionTarget: "farRow" } as const
		expect(play(position({ A: ["1,7"], B: ["4,4"] }, opts), "1,7", "0,8").promoted).toBe(true)
		expect(play(position({ A: ["4,4"], B: ["1,1"] }, opts, "B"), "1,1", "0,0").promoted).toBe(true)
		expect(play(position({ A: ["2,6"], B: ["4,4"] }, opts), "2,6", "2,7").promoted).toBe(false)
	})

	test("farRow on the 10-stone board: y = 6 for A and y = 2 for B", () => {
		const opts = { mode: 10 } as const
		const a = play(position({ A: ["2,5"], B: ["0,4"] }, opts), "2,5", "2,6")
		expect(a.promoted).toBe(true)
		expect(a.state.board.get(id("2,6"))?.king).toBe(true)
		expect(play(position({ A: ["0,4"], B: ["2,3"] }, opts, "B"), "2,3", "2,2").promoted).toBe(true)
		expect(play(position({ A: ["2,4"], B: ["0,6"] }, opts), "2,4", "2,5").promoted).toBe(false)
	})

	test("a stone that passes the target mid-jump and jumps on stays normal", () => {
		// 10-stone board: 2,4 over 2,5 lands on y = 6, then over 3,5 lands on 4,4
		const s = position({ A: ["2,4"], B: ["2,5", "3,5"] }, { mode: 10 })
		const r = play(s, "2,4", "2,6", "4,4")
		expect(r.promoted).toBe(false)
		expect(r.state.board.get(id("4,4"))?.king).toBe(false)
	})

	test("a stone that lands on the far row twice mid-jump and ends elsewhere stays normal (16 board)", () => {
		// 2,6 over 1,7 to 0,8, over 2,8 to 4,8, over 3,7 back to 2,6
		const s = position({ A: ["2,6"], B: ["1,7", "2,8", "3,7"] }, { promotionTarget: "farRow" })
		expect(has(s, "2,6", "0,8", "4,8", "2,6")).toBe(true)
		const r = play(s, "2,6", "0,8", "4,8", "2,6")
		expect(r.captured).toHaveLength(3)
		expect(r.promoted).toBe(false)
		expect(r.state.board.get(id("2,6"))?.king).toBe(false)
	})

	test("a jump that ends on the target promotes on the 10-stone board", () => {
		const r = play(position({ A: ["2,4"], B: ["2,5"] }, { mode: 10 }), "2,4", "2,6")
		expect(r.promoted).toBe(true)
	})

	test("king none: stones never promote", () => {
		for (const mode of [16, 10] as const) {
			const s = position({ A: [mode === 16 ? "2,7" : "2,5"], B: ["0,4"] }, { mode, king: "none" })
			expect(play(s, ...(mode === 16 ? ["2,7", "2,8"] : ["2,5", "2,6"])).promoted).toBe(false)
		}
	})

	test("a king that moves does not promote again and stays a king", () => {
		const r = play(position({ A: ["2,7*"], B: ["0,4"] }), "2,7", "2,8")
		expect(r.promoted).toBe(false)
		expect(r.state.board.get(id("2,8"))?.king).toBe(true)
	})
})

describe("King moves", () => {
	const onlyKing = (at: string) => position({ A: [`${at}*`], B: ["0,4"] })

	test("oddSteps: 1, 3, 5 and 7 along the middle column, in both directions", () => {
		expect(slidesFrom(onlyKing("2,0"), "2,0")).toEqual(
			path("0,0", "2,1", "2,3", "2,5", "2,7", "4,0"),
		)
		expect(has(onlyKing("2,0"), "2,0", "2,7")).toBe(true)
		const down = onlyKing("2,8")
		for (const y of [7, 5, 3, 1]) {
			expect(has(down, "2,8", `2,${y}`)).toBe(true)
		}
		for (const y of [6, 4, 2, 0]) {
			expect(has(down, "2,8", `2,${y}`)).toBe(false)
		}
	})

	test("oddSteps: 7 points is possible only on the middle column of the 16 board", () => {
		const line = (a: string, b: string) => {
			const l = board(16).lines.find((l) => l.includes(id(a)) && l.includes(id(b)))
			return l ? Math.abs(l.indexOf(id(a)) - l.indexOf(id(b))) : 0
		}
		const sevens = new Set<string>()
		for (const from of board(16).points) {
			const s = position({ A: [`${from}*`] })
			for (const t of legalTurns(s)) {
				const n = line(from, t.path[1] ?? "")
				expect(n % 2).toBe(1)
				if (n === 7) {
					sevens.add(`${from} ${t.path[1]}`)
				}
			}
		}
		expect([...sevens].sort()).toEqual(["2,0 2,7", "2,1 2,8", "2,7 2,0", "2,8 2,1"])
	})

	test("oddSteps on the 10 board: only 1 or 3 points fit", () => {
		const s = position({ A: ["0,2*"], B: ["4,4"] }, { mode: 10 })
		expect(slidesFrom(s, "0,2")).toEqual(path("0,3", "0,5", "1,2", "1,3", "3,2", "3,5"))
		const mid = position({ A: ["2,2*"], B: ["4,4"] }, { mode: 10 })
		expect(has(mid, "2,2", "2,3")).toBe(true)
		expect(has(mid, "2,2", "2,5")).toBe(true)
		expect(has(mid, "2,2", "2,6")).toBe(false)
		expect(has(mid, "2,2", "2,4")).toBe(false)
	})

	test("a king slides in any direction, backward too, without backwardMove", () => {
		const s = position({ A: ["2,4*"], B: ["0,6"] })
		expect(has(s, "2,4", "2,3")).toBe(true)
		expect(has(s, "2,4", "1,3")).toBe(true)
	})

	test("a king follows the triangle cross bar", () => {
		const s = position({ A: ["0,0*"], B: ["4,8"] })
		expect(has(s, "0,0", "2,0")).toBe(true)
		expect(has(s, "0,0", "4,0")).toBe(false) // 2 points
		const fly = position({ A: ["0,0*"], B: ["4,8"] }, { king: "flying" })
		expect(has(fly, "0,0", "4,0")).toBe(true)
	})

	test("flying: any number of empty points along one line", () => {
		const s = position({ A: ["2,0*"], B: ["0,4"] }, { king: "flying" })
		for (let y = 1; y <= 8; y++) {
			expect(has(s, "2,0", `2,${y}`)).toBe(true)
		}
		const ten = position({ A: ["2,2*"], B: ["0,4"] }, { mode: 10, king: "flying" })
		for (let y = 3; y <= 6; y++) {
			expect(has(ten, "2,2", `2,${y}`)).toBe(true)
		}
	})

	test("a slide stops at the first occupied point, own or opponent's", () => {
		for (const blocker of [
			{ A: ["2,0*", "2,4"], B: ["0,6"] },
			{ A: ["2,0*"], B: ["2,4", "0,6"] },
		]) {
			const s = position(blocker, { king: "flying" })
			expect(has(s, "2,0", "2,3")).toBe(true)
			expect(has(s, "2,0", "2,4")).toBe(false)
			expect(has(s, "2,0", "2,5")).toBe(false)
			expect(reason(s, turnOf("A", "2,0", "2,5"))).toBe("bad_path")
		}
	})

	test("a king captures only an adjacent stone and lands right behind it", () => {
		const far = position({ A: ["2,0*"], B: ["2,4"] }, { king: "flying" })
		expect(legalTurns(far).every((t) => !has(far, ...t.path) || t.path.length === 2)).toBe(true)
		expect(has(far, "2,0", "2,5")).toBe(false)
		expect(applyTurn(far, turnOf("A", "2,0", "2,3"))).toMatchObject({ ok: true })
		const near = position({ A: ["2,3*"], B: ["2,4"] }, { king: "flying" })
		expect(has(near, "2,3", "2,5")).toBe(true)
		expect(has(near, "2,3", "2,6")).toBe(false)
		expect(play(near, "2,3", "2,5").captured).toEqual(path("2,4"))
	})

	test("a king captures backward", () => {
		const s = position({ A: ["2,4*"], B: ["2,3"] })
		expect(has(s, "2,4", "2,2")).toBe(true)
	})

	test("a king multi-jumps like a stone", () => {
		const s = position({ A: ["2,3*"], B: ["2,4", "2,6"] })
		expect(has(s, "2,3", "2,5", "2,7")).toBe(true)
		expect(has(s, "2,3", "2,5")).toBe(false)
		expect(reason(s, turnOf("A", "2,3", "2,5"))).toBe("must_continue_jump")
		const r = play(s, "2,3", "2,5", "2,7")
		expect(r.captured).toEqual(path("2,4", "2,6"))
		expect(r.state.board.get(id("2,7"))?.king).toBe(true)
	})

	test("mustCapture leaves a king only its captures", () => {
		const s = position({ A: ["2,3*"], B: ["2,4"] }, { mustCapture: true })
		expect(legalTurns(s).map((t) => t.path.join(" "))).toEqual(["2,3 2,5"])
		expect(reason(s, turnOf("A", "2,3", "1,3"))).toBe("must_capture")
	})

	test("a clean king slide is refused with must_capture when a capture exists", () => {
		const s = position({ A: ["2,3*"], B: ["2,4"] }, { mustCapture: true, king: "flying" })
		expect(reason(s, turnOf("A", "2,3", "0,3"))).toBe("must_capture")
	})
})

describe("king_step_count", () => {
	test("oddSteps rejects a 2-step and a 4-step slide", () => {
		const s = position({ A: ["2,0*"], B: ["0,4"] })
		expect(reason(s, turnOf("A", "2,0", "2,2"))).toBe("king_step_count")
		expect(reason(s, turnOf("A", "2,0", "2,4"))).toBe("king_step_count")
		expect(reason(s, turnOf("A", "2,0", "2,3"))).toBe("ok")
	})

	test("a 2-step slide over a cross bar is king_step_count too", () => {
		const s = position({ A: ["0,0*"], B: ["4,8"] })
		expect(reason(s, turnOf("A", "0,0", "4,0"))).toBe("king_step_count")
	})

	test("an even slide over an occupied point is bad_path, and a clear even slide is king_step_count even when mustCapture applies", () => {
		const blocked = position({ A: ["2,0*", "2,1"], B: ["0,4"] })
		expect(reason(blocked, turnOf("A", "2,0", "2,2"))).toBe("bad_path")
		const capture = position({ A: ["2,0*", "2,6"], B: ["2,7"] }, { mustCapture: true })
		expect(reason(capture, turnOf("A", "2,0", "2,2"))).toBe("king_step_count")
	})

	test("flying accepts the same slide", () => {
		const s = position({ A: ["2,0*"], B: ["0,4"] }, { king: "flying" })
		expect(reason(s, turnOf("A", "2,0", "2,2"))).toBe("ok")
	})

	test("the 10 board rejects a 2-step slide too", () => {
		const s = position({ A: ["2,2*"], B: ["0,4"] }, { mode: 10 })
		expect(reason(s, turnOf("A", "2,2", "2,4"))).toBe("king_step_count")
	})
})

describe("kings in applyTurn and legalTurns", () => {
	test("applyTurn accepts exactly the legal king turns", () => {
		for (const king of ["oddSteps", "flying"] as const) {
			for (const mode of [16, 10] as Array<Mode>) {
				const s = position({ A: ["2,2*", "0,2"], B: ["3,4", "1,6"] }, { mode, king })
				for (const t of legalTurns(s)) {
					expect(applyTurn(s, t).ok).toBe(true)
				}
			}
		}
	})
})

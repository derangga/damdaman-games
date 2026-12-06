// Visual check for the Canvas 2D backend. Run: bun packages/renderer/dev/serve.ts
import { createCanvas2DRenderer } from "../src/index"
import type { BoardData, Seat } from "../src/index"
import { board10, board16, startStones } from "../test/boards"

const show = async (id: string, b: BoardData, you: Seat) => {
	const canvas = document.querySelector<HTMLCanvasElement>(`#${id}`)
	if (!canvas) {
		return
	}
	const r = createCanvas2DRenderer()
	await r.init(canvas)
	r.setBoard(b)
	r.setOrientation(you)
	const kings = new Set(["2,3", "2,5"])
	const stones = startStones(b).map((s) => ({ ...s, king: kings.has(s.point) }))
	r.updateStones(stones)
	r.showPath(["0,4", "2,4", "4,4"], ["1,4", "3,4"])
	canvas.addEventListener("pointerdown", (e) => {
		const rect = canvas.getBoundingClientRect()
		console.log(id, r.pick(e.clientX - rect.left, e.clientY - rect.top))
	})
}

await show("b16", board16, "B")
await show("b10", board10, "A")

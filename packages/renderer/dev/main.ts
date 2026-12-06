// Visual check for the renderer backends. Run: bun packages/renderer/dev/serve.ts
// Add ?backend=webgl2 or ?backend=canvas2d to pick one. With none, createRenderer picks.
import { createCanvas2DRenderer, createRenderer, createWebGL2Renderer } from "../src/index"
import { THEME_IDS, THEMES } from "../src/index"
import type { BoardData, BoardTheme, Renderer, Seat, StoneInstance, StoneStyle } from "../src/index"
import { board10, board16, startStones } from "../test/boards"

const forced = { webgl2: createWebGL2Renderer, canvas2d: createCanvas2DRenderer }
const backend = new URLSearchParams(location.search).get("backend")
const create = (): Renderer =>
	backend === "webgl2" || backend === "canvas2d" ? forced[backend]() : createRenderer()

const STYLES: ReadonlyArray<StoneStyle> = ["glossy", "paper", "random"]
const params = new URLSearchParams(location.search)
const startTheme = THEME_IDS.find((id) => id === params.get("theme")) ?? "toy"
const startStyle = STYLES.find((id) => id === params.get("style")) ?? "glossy"

/** One theme picker and one style picker for a canvas. Each changes only its own renderer. */
const addPicks = (id: string, r: Renderer) => {
	const box = document.querySelector(`.picks[data-for="${id}"]`)
	const pick = <T extends string>(
		options: ReadonlyArray<T>,
		label: (o: T) => string,
		value: T,
		apply: (o: T) => void,
	) => {
		const select = document.createElement("select")
		for (const o of options) {
			select.add(new Option(label(o), o, false, o === value))
		}
		select.addEventListener("change", () => {
			const chosen = options.find((o) => o === select.value)
			if (chosen) {
				apply(chosen)
			}
		})
		box?.append(select)
	}
	pick<BoardTheme>(
		THEME_IDS,
		(o) => THEMES[o].label,
		startTheme,
		(o) => r.setBoardTheme(o),
	)
	pick<StoneStyle>(
		STYLES,
		(o) => o,
		startStyle,
		(o) => r.setStoneStyle(o),
	)
}

const players: Array<{ r: Renderer; stones: Array<StoneInstance> }> = []

const show = async (id: string, b: BoardData, you: Seat) => {
	const canvas = document.querySelector<HTMLCanvasElement>(`#${id}`)
	if (!canvas) {
		return
	}
	const r = create()
	r.setBoardTheme(startTheme) // before init: the theme and style wait for the canvas
	r.setStoneStyle(startStyle)
	await r.init(canvas)
	addPicks(id, r)
	r.setBoard(b)
	r.setOrientation(you)
	const kings = new Set(["2,3", "2,5"])
	const stones = startStones(b).map((s) => ({ ...s, king: kings.has(s.point) }))
	r.updateStones(stones)
	r.showPath(["0,4", "2,4", "4,4"], ["1,4", "3,4"])
	players.push({ r, stones })
	canvas.addEventListener("pointerdown", (e) => {
		const rect = canvas.getBoundingClientRect()
		const point = r.pick(e.clientX - rect.left, e.clientY - rect.top)
		console.log(id, point)
		canvas.dataset.picked = point ?? ""
	})
	if (backend === "webgl2" || backend === "canvas2d") {
		const caption = canvas.parentElement?.querySelector("figcaption")
		if (caption) {
			caption.textContent += `, ${backend}`
		}
	}
}

await show("b16", board16, "B")
await show("b10", board10, "A")

// A slide, then a hop over a stone that the first move clears a landing for.
document.querySelector("#play")?.addEventListener("click", () => {
	for (const { r, stones } of players) {
		r.showPath([], [])
		r.updateStones(stones.filter((s) => s.point !== "2,6"))
		void r.animate([
			{ path: ["2,3", "2,4"], captured: [] },
			{ path: ["2,4", "2,6"], captured: ["2,5"] },
		])
	}
})
document.querySelector("#reduced")?.addEventListener("change", (e) => {
	for (const { r } of players) {
		r.setReducedMotion(e.target.checked)
	}
})

// Visual check for the renderer backends. Run: bun packages/renderer/dev/serve.ts
// Add ?backend=webgpu, ?backend=webgl2 or ?backend=canvas2d to force a main-thread backend. With ?backend=worker, or
// none, the board is drawn in a worker where the browser allows it, and "Block main thread" shows the worker kept
// drawing. Add ?still for the fixed start position with its path and hints and no animation: take the screenshot when
// <html data-ready> is set. The gate compares ?backend=webgpu&still with ?backend=webgl2&still, see docs/guides/local-development.md, "Compare the renderer backends".
import {
	createCanvas2DRenderer,
	createRenderer,
	createWebGL2Renderer,
	createWebGPURenderer,
	createWorkerRenderer,
} from "../src/index"
import { THEME_IDS, THEMES } from "../src/index"
import type { BoardData, BoardTheme, Renderer, Seat, StoneInstance, StoneStyle } from "../src/index"
import { observeSize } from "../src/shared/observe"
import { board10, board16, startStones } from "../test/boards"

const forced = {
	webgpu: createWebGPURenderer,
	webgl2: createWebGL2Renderer,
	canvas2d: createCanvas2DRenderer,
}
const backend = new URLSearchParams(location.search).get("backend")
/** A renderer for a canvas. `size` is set when the page must feed it the size, `frames` when it draws in a worker. */
const create = (canvas: HTMLCanvasElement) => {
	if (backend === "webgpu" || backend === "webgl2" || backend === "canvas2d") {
		const main = forced[backend]()
		return {
			r: main as Renderer,
			size: (width: number, height: number, dpr: number) => main.resize(width, height, dpr),
			frames: null,
		}
	}
	if ("transferControlToOffscreen" in canvas && typeof Worker !== "undefined") {
		const worker = createWorkerRenderer()
		return { r: worker as Renderer, size: null, frames: () => worker.frames() }
	}
	return { r: createRenderer(), size: null, frames: null }
}

const STYLES: ReadonlyArray<StoneStyle> = ["glossy", "paper", "random"]
const params = new URLSearchParams(location.search)
const startTheme = THEME_IDS.find((id) => id === params.get("theme")) ?? "toy"
const startStyle = STYLES.find((id) => id === params.get("style")) ?? "glossy"
const still = params.has("still")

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

const players: Array<{
	r: Renderer
	stones: Array<StoneInstance>
	frames: (() => Promise<number>) | null
}> = []

const show = async (id: string, b: BoardData, you: Seat) => {
	const canvas = document.querySelector<HTMLCanvasElement>(`#${id}`)
	if (!canvas) {
		return
	}
	const { r, size, frames } = create(canvas)
	r.setBoardTheme(startTheme) // before init: the theme and style wait for the canvas
	r.setStoneStyle(startStyle)
	await r.init(canvas)
	if (size) {
		observeSize(canvas, size)
	}
	addPicks(id, r)
	r.setBoard(b)
	r.setOrientation(you)
	const kings = new Set(["2,3", "2,5"])
	const stones = startStones(b).map((s) => ({ ...s, king: kings.has(s.point) }))
	r.updateStones(stones)
	r.showPath(["0,4", "2,4", "4,4"], ["1,4", "3,4"])
	players.push({ r, stones, frames })
	canvas.addEventListener("pointerdown", (e) => {
		const rect = canvas.getBoundingClientRect()
		void r.pick(e.clientX - rect.left, e.clientY - rect.top).then((point) => {
			console.log(id, point)
			canvas.dataset.picked = point ?? ""
		})
	})
	const caption = canvas.parentElement?.querySelector("figcaption")
	if (caption) {
		caption.textContent += `, ${drawnBy(size !== null, frames !== null)}`
	}
}

/** Where a renderer draws, for its caption: the forced backend, else a worker or the main thread. */
const drawnBy = (forcedBackend: boolean, inWorker: boolean) => {
	if (forcedBackend) {
		return backend
	}
	return inWorker ? "worker" : "main thread"
}

await show("b16", board16, "B")
await show("b10", board10, "A")
if (still) {
	// The lift of the path's first stone takes 140 ms, so wait it out before the page says it is steady.
	setTimeout(() => {
		document.documentElement.dataset.ready = ""
	}, 500)
}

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

// A stone that slides back and forth for about 4 s, so frames are due during the whole block. The count is the
// worker's own, so it shows whether the board kept drawing while this thread did nothing.
const blockFrames = document.querySelector("#block-frames")
const block = async () => {
	const worker = players.find((p) => p.frames)
	if (!worker?.frames || !blockFrames) {
		console.log("frames during block: needs a worker renderer, use ?backend=worker")
		return
	}
	const back = { path: ["2,3", "2,4"], captured: [] }
	const forth = { path: ["2,4", "2,3"], captured: [] }
	for (const { r, stones } of players) {
		r.showPath([], [])
		r.updateStones(stones)
		void r.animate(Array.from({ length: 14 }, (_, i) => (i % 2 ? forth : back)))
	}
	await new Promise((resolve) => {
		setTimeout(resolve, 100) // let the worker start drawing
	})
	const before = await worker.frames()
	const end = performance.now() + 1000
	while (performance.now() < end) {
		// a long task
	}
	const after = await worker.frames()
	const text = `frames during block: ${after - before}`
	console.log(text)
	blockFrames.textContent = text
}
document.querySelector("#block")?.addEventListener("click", () => void block())
document.querySelector("#reduced")?.addEventListener("change", (e) => {
	for (const { r } of players) {
		r.setReducedMotion(e.target.checked)
	}
})
